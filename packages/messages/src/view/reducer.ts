import {
  readLogEntry,
  type AttachmentEvent,
  type EventEnvelope,
  type ExampleCompletedEvent,
  type ExampleStartedEvent,
  type HookEvent,
  type ScenarioCompletedEvent,
  type ScenarioOutcome,
  type StepCompletedEvent,
  type StepStartedEvent,
  type TestEvent,
  type TestListener,
} from "@autometa/events";
import type { SimpleExampleGroup, SimplePickle, SimplePickleStep, SimpleScenarioOutline } from "@autometa/gherkin";

import { failedRunHookOf, type FailedRunHook } from "./failed-hook.js";
import { toViewError, type ErrorViewContext } from "./error.js";
import { createRelativiser, locationOfSourceRef } from "./location.js";
import type {
  ScenarioView,
  ViewAttachment,
  ViewAttempt,
  ViewError,
  ViewItem,
  ViewLocation,
  ViewLogEntry,
} from "./types.js";

export interface ScenarioViewsOptions {
  /** Called once for each scenario, when its last `scenario.completed` (or `example.completed`) has arrived. */
  readonly onScenario: (view: ScenarioView) => void | Promise<void>;
  /**
   * The project root, an absolute path. Files in the view are written relative to it. Without it they are written as
   * the events give them.
   */
  readonly root?: string;
  /** Where the step definition with this id is (`StepDefinition.id`). A host that has no plans passes nothing. */
  readonly definitions?: (definitionId: string) => ViewLocation | undefined;
  /**
   * Whether a stack frame's file is Node's or Autometa's, not the project's. Pass `isFrameworkStackFile` from
   * `@autometa/errors/node`: the rule lives there once. It is passed in, not imported, so this module has no Node
   * import and a report that runs where Node does not can use it (passing `() => false`).
   */
  readonly isFrameworkFile: (file: string) => boolean;
  /**
   * Masks the secrets in every string of the view: pass `redact` from `@autometa/env`. Required, so that a view
   * never carries a secret because a caller forgot; a caller with nothing to mask passes `(text) => text`.
   */
  readonly redact: (text: string) => string;
  /**
   * For a caller that says once what a `BeforeRun` hook threw, not under every scenario the hook was setting up. Called
   * for each such scenario with the hook and what it threw; what it returns is the scenario's error, and the hook is no
   * item of it. The same hook object is passed for one failure, so the caller can tell it has said it. Without this, each
   * scenario has a failed item with the whole error.
   */
  readonly reportBeforeRun?: (hook: FailedRunHook, thrown: ViewError) => ViewError;
}

interface MutableItem {
  kind: "step" | "hook";
  keyword?: string;
  text: string;
  origin?: "background";
  status: ViewItem["status"];
  durationMs?: number;
  location?: ViewLocation;
  definition?: ViewLocation;
  error?: ViewError;
  /** Internal: what was thrown, to tell whether a scenario's error is one an item already shows. */
  rawError?: unknown;
  logs: ViewLogEntry[];
  attachments: ViewAttachment[];
  /** Internal: the step's place among the pickle's steps, and its id. */
  stepIndex?: number;
  stepId?: string;
  /** Internal: which hook this is. */
  hookKind?: string;
  hookId?: string;
}

interface MutableAttempt {
  /** Internal: a failed `BeforeRun` the caller reports left no item, and the steps still did not run. */
  notSetUp?: boolean;
  attempt: number;
  repeat?: { index: number; of: number };
  status: ViewAttempt["status"];
  durationMs?: number;
  reason?: string;
  items: MutableItem[];
  error?: ViewError;
  logs: ViewLogEntry[];
  closed: boolean;
}

interface Run {
  readonly pickle: SimplePickle;
  example?: { readonly outline: SimpleScenarioOutline; readonly group: SimpleExampleGroup };
  readonly attempts: MutableAttempt[];
  outcome?: ScenarioOutcome;
}

/** The error the user's code threw: the runner wraps a step's failure in a `GherkinStepError` that has it as its `cause`. */
function unwrapThrown(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 5; depth += 1) {
    const holder = current as { name?: unknown; cause?: unknown } | null;
    if (typeof holder === "object" && holder !== null && holder.name === "GherkinStepError" && typeof holder.cause === "object" && holder.cause !== null) {
      current = holder.cause;
      continue;
    }
    break;
  }
  return current;
}

/** Strings in an outcome that say which of a fixed set it is, so they are left as they are. */
const OUTCOME_FIXED_KEYS = new Set(["status", "state"]);

/**
 * A copy of the outcome with every free-form string masked (a quarantine's reason, owner, issue, and any string a later
 * version adds). Written as a walk, not a list of fields, so a new field cannot be forgotten.
 */
function redactOutcome(outcome: ScenarioOutcome, redact: (text: string) => string): ScenarioOutcome {
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === "string") {
      return key !== undefined && OUTCOME_FIXED_KEYS.has(key) ? value : redact(value);
    }
    if (Array.isArray(value)) {
      return value.map((entry) => walk(entry));
    }
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, walk(entry, name)]));
    }
    return value;
  };
  return walk(outcome) as ScenarioOutcome;
}

const HOOK_LABELS: Readonly<Record<string, string>> = {
  beforeScenario: "Before",
  afterScenario: "After",
};

/** `beforeStep` is `BeforeStep`; the two scenario hooks have the short names the API gives them. */
function hookLabelOf(kind: string, name: string | undefined, redact: (text: string) => string): string {
  const label = HOOK_LABELS[kind] ?? `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  return redact(name !== undefined && name.length > 0 ? `${label}: ${name}` : label);
}

/** The hooks that run after the steps: a step that never ran sits before them. */
function isTrailingHook(item: MutableItem): boolean {
  return item.kind === "hook" && item.hookKind !== undefined && item.hookKind.startsWith("after") && item.hookKind !== "afterStep";
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function base64Length(text: string): number {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((text.length * 3) / 4) - padding);
}

function decodeBase64(text: string): string {
  const binary = typeof atob === "function" ? atob(text) : "";
  let bytes = "";
  for (let index = 0; index < binary.length; index += 1) {
    bytes += `%${binary.charCodeAt(index).toString(16).padStart(2, "0")}`;
  }
  try {
    return decodeURIComponent(bytes);
  } catch {
    return binary;
  }
}

/** `Pending(reason)` is recorded on the execution result; an error payload may carry it too. */
function pendingReasonOf(metadata: ScenarioCompletedEvent["metadata"]): string | undefined {
  for (const holder of [metadata?.error, metadata?.result]) {
    const reason = (holder as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === "string" && reason.length > 0) {
      return reason;
    }
  }
  return undefined;
}

/**
 * Builds one {@link ScenarioView} per scenario from the events of a run, and hands each to `onScenario` when the
 * scenario is over. Register the result with `registerTestListener`.
 *
 * Every runtime that has the events in the process that runs the scenario can use it: it reads the `scenario.*`,
 * `example.*`, `step.*`, `hook.*` and `attachment` events, and keeps a scenario's state until the event that carries
 * its outcome arrives. Scenarios that run at the same time do not mix: state is kept by pickle.
 */
export function createScenarioViews(options: ScenarioViewsOptions): TestListener {
  const { redact } = options;
  const relativeToRoot = createRelativiser(options.root);
  // A path can carry a secret, so every file in the view is masked: item locations, definitions and frames alike.
  const relative = (file: string): string => redact(relativeToRoot(file));
  const errorContext: ErrorViewContext = {
    relative,
    redact,
    isFrameworkFile: options.isFrameworkFile,
  };
  const runs = new Map<string, Run>();

  const runOf = (pickle: SimplePickle): Run => {
    let run = runs.get(pickle.id);
    if (!run) {
      run = { pickle, attempts: [] };
      runs.set(pickle.id, run);
    }
    return run;
  };

  const newAttempt = (run: Run): MutableAttempt => {
    const attempt: MutableAttempt = {
      attempt: run.attempts.length,
      status: "running",
      items: [],
      logs: [],
      closed: false,
    };
    run.attempts.push(attempt);
    return attempt;
  };

  /** The attempt that is running now: the last one, or a new one when the last has ended. */
  const currentOf = (run: Run): MutableAttempt => {
    const last = run.attempts[run.attempts.length - 1];
    return last && !last.closed ? last : newAttempt(run);
  };

  const locationOfStep = (step: SimplePickleStep, pickle: SimplePickle): ViewLocation | undefined => {
    const uri = step.uri ?? pickle.uri ?? pickle.feature.uri;
    if (uri === undefined || !step.location) {
      return undefined;
    }
    return { file: relative(uri), line: step.location.line, column: step.location.column };
  };

  const stepItemOf = (step: SimplePickleStep, pickle: SimplePickle, index: number | undefined): MutableItem => {
    const location = locationOfStep(step, pickle);
    const scenarioLine = pickle.scenario.location?.line ?? 1;
    return {
      kind: "step",
      keyword: redact(step.keyword),
      text: redact(step.text),
      ...(step.location && step.location.line < scenarioLine ? { origin: "background" as const } : {}),
      status: "running",
      ...(location ? { location } : {}),
      logs: [],
      attachments: [],
      stepId: step.id,
      ...(index !== undefined ? { stepIndex: index } : {}),
    };
  };

  const onStepStarted = (event: StepStartedEvent): void => {
    const attempt = currentOf(runOf(event.pickle));
    const item = stepItemOf(event.step, event.pickle, event.metadata?.index);
    const definitionId = event.metadata?.definitionId;
    const definition = typeof definitionId === "string" ? options.definitions?.(definitionId) : undefined;
    if (definition) {
      item.definition = { ...definition, file: relative(definition.file) };
    }
    attempt.items.push(item);
  };

  const findStep = (attempt: MutableAttempt, stepId: string, index: number | undefined): MutableItem | undefined => {
    for (let at = attempt.items.length - 1; at >= 0; at -= 1) {
      const item = attempt.items[at];
      if (item?.kind !== "step" || item.stepId !== stepId) {
        continue;
      }
      if (item.status === "running" && (index === undefined || item.stepIndex === undefined || item.stepIndex === index)) {
        return item;
      }
    }
    return undefined;
  };

  const onStepCompleted = (event: StepCompletedEvent): void => {
    const run = runOf(event.pickle);
    const attempt = currentOf(run);
    const index = event.metadata?.index;
    let item = findStep(attempt, event.step.id, index);
    if (!item) {
      item = stepItemOf(event.step, event.pickle, index);
      attempt.items.push(item);
    }
    const metadata = event.metadata;
    item.status = metadata?.status ?? "passed";
    if (metadata?.durationMs !== undefined) {
      item.durationMs = metadata.durationMs;
    }
    if (metadata?.error !== undefined) {
      item.error = toViewError(metadata.error, errorContext);
      item.rawError = metadata.error;
    }
    const definitionId = metadata?.definitionId;
    if (item.definition === undefined && typeof definitionId === "string") {
      const definition = options.definitions?.(definitionId);
      if (definition) {
        item.definition = { ...definition, file: relative(definition.file) };
      }
    }
  };

  const hookPickleOf = (event: HookEvent): SimplePickle | undefined => event.pickle ?? event.hook.pickle;

  const hookIdOf = (event: HookEvent): string | undefined => {
    const id = event.metadata?.hookId;
    return typeof id === "string" ? id : undefined;
  };

  const onHookStarted = (event: HookEvent): void => {
    const pickle = hookPickleOf(event);
    if (!pickle) {
      // A hook of a feature, a rule or the process belongs to no scenario.
      return;
    }
    const attempt = currentOf(runOf(pickle));
    const location = locationOfSourceRef(event.hook.source, relative);
    const hookId = hookIdOf(event);
    attempt.items.push({
      kind: "hook",
      text: hookLabelOf(event.hook.kind, event.hook.name, redact),
      status: "running",
      ...(location ? { location } : {}),
      logs: [],
      attachments: [],
      hookKind: event.hook.kind,
      ...(hookId !== undefined ? { hookId } : {}),
    });
  };

  const findHook = (attempt: MutableAttempt, kind: string, hookId: string | undefined): MutableItem | undefined => {
    for (let at = attempt.items.length - 1; at >= 0; at -= 1) {
      const item = attempt.items[at];
      if (item?.kind === "hook" && item.status === "running" && item.hookKind === kind && item.hookId === hookId) {
        return item;
      }
    }
    return undefined;
  };

  const onHookCompleted = (event: HookEvent): void => {
    const pickle = hookPickleOf(event);
    if (!pickle) {
      return;
    }
    const attempt = currentOf(runOf(pickle));
    const item = findHook(attempt, event.hook.kind, hookIdOf(event));
    if (!item) {
      return;
    }
    item.status = event.metadata?.status ?? "passed";
    if (event.metadata?.durationMs !== undefined) {
      item.durationMs = event.metadata.durationMs;
    }
    if (event.metadata?.error !== undefined) {
      item.error = toViewError(event.metadata.error, errorContext);
      item.rawError = event.metadata.error;
    }
  };

  /** The step or hook an attachment was made in. */
  const ownerOf = (attempt: MutableAttempt, event: AttachmentEvent): MutableItem | undefined => {
    if (event.hook) {
      const id = event.metadata?.hookId;
      return findHook(attempt, event.hook.kind, typeof id === "string" ? id : undefined);
    }
    if (event.step) {
      for (let at = attempt.items.length - 1; at >= 0; at -= 1) {
        const item = attempt.items[at];
        if (item?.kind === "step" && item.stepId === event.step.id) {
          return item;
        }
      }
    }
    return undefined;
  };

  const onAttachment = (event: AttachmentEvent): void => {
    const pickle = event.pickle ?? event.hook?.pickle;
    if (!pickle) {
      return;
    }
    const attempt = currentOf(runOf(pickle));
    const owner = ownerOf(attempt, event);
    // The one place a log entry is read from an attachment: `readLogEntry` knows the media type and its parameters.
    // It is asked about the media type first, so only a log entry's body is ever decoded: a screenshot's bytes are
    // counted below, never decoded.
    const logEntry = readLogEntry({ mediaType: event.mediaType, body: "" });
    if (logEntry) {
      const text = event.encoding === "base64" ? decodeBase64(event.body) : event.body;
      const entry: ViewLogEntry = { level: logEntry.level, source: logEntry.source, text: redact(text), at: event.timestamp };
      (owner ? owner.logs : attempt.logs).push(entry);
      return;
    }
    if (!owner) {
      return;
    }
    owner.attachments.push({
      ...(event.name !== undefined ? { name: redact(event.name) } : {}),
      ...(event.fileName !== undefined ? { fileName: redact(event.fileName) } : {}),
      mediaType: redact(event.mediaType),
      bytes: event.encoding === "base64" ? base64Length(event.body) : utf8Length(event.body),
    });
  };

  const onExampleStarted = (event: ExampleStartedEvent): void => {
    const run = runOf(event.pickle);
    run.example = { outline: event.scenarioOutline, group: event.example };
  };

  /** Steps that have no item (a Before hook failed, so none ran) are skipped steps: list them. */
  const addMissingSteps = (run: Run, attempt: MutableAttempt): void => {
    if (attempt.items.length === 0 && attempt.notSetUp !== true) {
      return;
    }
    // A step the events number is claimed by its number. One they do not (the index is optional) claims the first step of
    // the pickle with its id that nothing claimed yet, so equal steps (`And a`, `And a`) are told apart by their order.
    const seen = new Set<number>();
    for (const item of attempt.items) {
      if (item.stepIndex !== undefined) {
        seen.add(item.stepIndex);
      }
    }
    for (const item of attempt.items) {
      if (item.kind === "step" && item.stepIndex === undefined) {
        const claimed = run.pickle.steps.findIndex((step, index) => !seen.has(index) && (step.id === item.stepId || step.astNodeIds?.includes(item.stepId ?? "")));
        if (claimed >= 0) {
          seen.add(claimed);
        }
      }
    }
    let at = attempt.items.length;
    while (at > 0 && isTrailingHook(attempt.items[at - 1] as MutableItem)) {
      at -= 1;
    }
    const missing: MutableItem[] = [];
    run.pickle.steps.forEach((step, index) => {
      if (!seen.has(index)) {
        missing.push({ ...stepItemOf(step, run.pickle, index), status: "skipped" });
      }
    });
    attempt.items.splice(at, 0, ...missing);
  };

  /** Whether an item already shows this error: the one it was given, or one with the same name and message. */
  const isShown = (attempt: MutableAttempt, error: unknown): boolean => {
    if (attempt.items.some((item) => item.rawError === error)) {
      return true;
    }
    const view = toViewError(error, errorContext);
    return attempt.items.some((item) => item.error?.name === view.name && item.error.message === view.message);
  };

  /**
   * The errors of a scenario that no item shows. The runner throws a step's failure and its AfterStep hook's together,
   * before `step.completed`: the hook item has its error and the step is still running with none. Each such error goes
   * to the running step that has none (it failed), else it is the attempt's own.
   */
  const unshownErrors = (attempt: MutableAttempt, error: unknown): unknown[] => {
    const thrown = unwrapThrown(error);
    if (isShown(attempt, thrown)) {
      return [];
    }
    const causes = (thrown as { cause?: unknown } | null)?.cause;
    if (Array.isArray(causes)) {
      return causes.flatMap((cause) => unshownErrors(attempt, cause));
    }
    return [thrown];
  };

  const attachUnshownErrors = (attempt: MutableAttempt, error: unknown): void => {
    for (const unshown of unshownErrors(attempt, error)) {
      const running = attempt.items.find((item) => item.kind === "step" && item.status === "running" && item.error === undefined);
      if (running) {
        running.status = "failed";
        running.error = toViewError(unshown, errorContext);
        running.rawError = unshown;
      } else if (attempt.error === undefined) {
        attempt.error = toViewError(unshown, errorContext);
      }
    }
  };

  /**
   * A `BeforeRun` or `BeforeAll` hook that failed is not one of the scenario's own, so it has no item yet: the scenario
   * it was setting up gets one, with the hook's name and error, ahead of everything that did not run.
   */
  const addFailedRunHooks = (attempt: MutableAttempt, error: unknown): void => {
    for (const thrown of unshownErrors(attempt, error)) {
      const hook = failedRunHookOf(thrown);
      if (!hook) {
        continue;
      }
      if (hook.kind === "BeforeRun" && options.reportBeforeRun) {
        // The caller has said what the hook threw: the scenario says only what the caller answers.
        attempt.error ??= options.reportBeforeRun(hook, toViewError(thrown, errorContext));
        attempt.notSetUp = true;
        continue;
      }
      const location = locationOfSourceRef(hook.source, relative);
      attempt.items.unshift({
        kind: "hook",
        text: redact(hook.name !== undefined ? `${hook.kind}: ${hook.name}` : `${hook.kind} hook`),
        status: "failed",
        ...(location ? { location } : {}),
        error: toViewError(thrown, errorContext),
        rawError: thrown,
        logs: [],
        attachments: [],
        hookKind: hook.kind,
      });
    }
  };

  const closeAttempt = (run: Run, event: ScenarioCompletedEvent): MutableAttempt => {
    const attempt = currentOf(run);
    const metadata = event.metadata;
    attempt.status = metadata?.status ?? metadata?.outcome?.status ?? "passed";
    if (typeof metadata?.attempt === "number") {
      attempt.attempt = metadata.attempt;
    }
    if (metadata?.repeat) {
      attempt.repeat = { index: metadata.repeat.index, of: metadata.repeat.of };
    }
    if (metadata?.durationMs !== undefined) {
      attempt.durationMs = metadata.durationMs;
    }
    const reason = metadata?.reason ?? (attempt.status === "pending" || attempt.status === "skipped" ? pendingReasonOf(metadata) : undefined);
    if (reason !== undefined) {
      attempt.reason = redact(reason);
    }
    const failed = attempt.status !== "passed" && attempt.status !== "skipped" && attempt.status !== "pending";
    if (metadata?.error !== undefined && failed) {
      addFailedRunHooks(attempt, metadata.error);
    }
    addMissingSteps(run, attempt);
    if (metadata?.error !== undefined && failed) {
      attachUnshownErrors(attempt, metadata.error);
    }
    attempt.closed = true;
    return attempt;
  };

  const viewOf = (run: Run): ScenarioView => {
    const { pickle } = run;
    const uri = pickle.uri ?? pickle.feature.uri;
    const outlineRef = run.example?.outline;
    const outline =
      outlineRef !== undefined
        ? { keyword: redact(outlineRef.keyword), name: redact(outlineRef.name) }
        : pickle.scenario.type === "scenario_outline"
          ? { keyword: redact(pickle.scenario.keyword ?? "Scenario Outline"), name: redact(pickle.scenario.name) }
          : undefined;
    let example: ScenarioView["example"];
    if (run.example) {
      const { outline: owner, group } = run.example;
      const compiled =
        owner.compiledScenarios?.find((candidate) => candidate.id === pickle.id && candidate.exampleGroupId === group.id) ??
        owner.compiledScenarios?.find((candidate) => candidate.id === pickle.id);
      const index = compiled?.exampleIndex ?? 0;
      const row = group.tableBody[index];
      const values: Record<string, string> = {};
      group.tableHeader.forEach((header, column) => {
        const cell = row?.[column];
        if (cell !== undefined) {
          values[redact(header)] = redact(cell);
        }
      });
      example = { index, ...(row ? { values } : {}) };
    }
    const location = pickle.scenario.location
      ? {
          file: uri !== undefined ? relative(uri) : "",
          line: pickle.scenario.location.line,
          column: pickle.scenario.location.column,
        }
      : undefined;
    return {
      version: 1,
      feature: {
        keyword: redact(pickle.feature.keyword ?? "Feature"),
        name: redact(pickle.feature.name),
        ...(uri !== undefined ? { uri: relative(uri) } : {}),
      },
      ...(pickle.rule ? { rule: { keyword: redact(pickle.rule.keyword ?? "Rule"), name: redact(pickle.rule.name) } } : {}),
      ...(outline ? { outline } : {}),
      ...(example ? { example } : {}),
      keyword: run.example ? "Example" : redact(pickle.scenario.keyword ?? "Scenario"),
      name: redact(pickle.name),
      ...(location && location.file.length > 0 ? { location } : {}),
      tags: pickle.tags.map(redact),
      attempts: run.attempts.map(attemptView),
      ...(run.outcome ? { outcome: redactOutcome(run.outcome, redact) } : {}),
    };
  };

  const onScenarioCompleted = (event: ScenarioCompletedEvent): void | Promise<void> => {
    const run = runOf(event.pickle);
    const outcome = event.metadata?.outcome;
    closeAttempt(run, event);
    if (!outcome) {
      // Another attempt follows.
      return undefined;
    }
    run.outcome = outcome;
    if (run.example) {
      // The row's `example.completed` comes next and ends the scenario.
      return undefined;
    }
    runs.delete(event.pickle.id);
    return options.onScenario(viewOf(run));
  };

  const onExampleCompleted = (event: ExampleCompletedEvent): void | Promise<void> => {
    const run = runs.get(event.pickle.id);
    const outcome = event.metadata?.outcome;
    if (!run || !outcome) {
      return undefined;
    }
    run.outcome = outcome;
    runs.delete(event.pickle.id);
    return options.onScenario(viewOf(run));
  };

  const handle = (event: TestEvent): void | Promise<void> => {
    switch (event.type) {
      case "example.started":
        onExampleStarted(event);
        return undefined;
      case "scenario.started": {
        const run = runOf(event.pickle);
        const last = run.attempts[run.attempts.length - 1];
        if (!last || last.closed) {
          newAttempt(run);
        }
        return undefined;
      }
      case "step.started":
        onStepStarted(event);
        return undefined;
      case "step.completed":
        onStepCompleted(event);
        return undefined;
      case "hook.started":
        onHookStarted(event);
        return undefined;
      case "hook.completed":
        onHookCompleted(event);
        return undefined;
      case "attachment":
        onAttachment(event);
        return undefined;
      case "scenario.completed":
        return onScenarioCompleted(event);
      case "example.completed":
        return onExampleCompleted(event);
      default:
        return undefined;
    }
  };

  return {
    onEvent(envelope: EventEnvelope<TestEvent>) {
      return handle(envelope.event);
    },
  };
}

function itemView(item: MutableItem): ViewItem {
  return {
    kind: item.kind,
    ...(item.keyword !== undefined ? { keyword: item.keyword } : {}),
    text: item.text,
    ...(item.origin ? { origin: item.origin } : {}),
    status: item.status,
    ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
    ...(item.location ? { location: item.location } : {}),
    ...(item.definition ? { definition: item.definition } : {}),
    ...(item.error ? { error: item.error } : {}),
    logs: item.logs,
    attachments: item.attachments,
  };
}

function attemptView(attempt: MutableAttempt): ViewAttempt {
  return {
    attempt: attempt.attempt,
    ...(attempt.repeat ? { repeat: attempt.repeat } : {}),
    status: attempt.status,
    ...(attempt.durationMs !== undefined ? { durationMs: attempt.durationMs } : {}),
    ...(attempt.reason !== undefined ? { reason: attempt.reason } : {}),
    items: attempt.items.map(itemView),
    ...(attempt.error ? { error: attempt.error } : {}),
    logs: attempt.logs,
  };
}
