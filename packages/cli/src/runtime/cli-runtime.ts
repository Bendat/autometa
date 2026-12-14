import "source-map-support/register.js";

import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import type { CollectionSource, ExecutorRuntime, HookHandler, SuiteFn, TestFn } from "@autometa/executor";
import { releaseConsoleCapture } from "@autometa/executor/internal";

import { isNoVerdictStatus, registerTestListener, type HookDescriptor, type ScenarioOutcome } from "@autometa/events";
import { redact } from "@autometa/env";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { createTerminalReport, type TerminalLogs } from "@autometa/messages/terminal";
import {
  createRelativiser,
  createScenarioViews,
  toViewError,
  type ErrorViewContext,
  type ScenarioView,
  type ViewError,
  type ViewLocation,
} from "@autometa/messages/view";

import { isFailingStatus, type HookFailure, type RuntimeSummary, type ScenarioReport, type ScenarioStatus } from "./types";

export type { HookFailure, RuntimeSummary, ScenarioReport } from "./types";

/**
 * Stable code of the warning emitted when a callback that reports a feature while features are
 * collected throws. The run continues, so the warning is the only sign of the failure.
 */
export const COLLECTION_REPORT_FAILED_CODE = "AM3103";

function warnCollectionReportFailed(source: CollectionSource | undefined, error: unknown): void {
  const where = source
    ? ` of feature "${source.feature}"${source.uri ? ` (${source.uri})` : ""}`
    : "";
  const message =
    `The report${where} failed while features were collected: ` +
    `${error instanceof Error ? error.message : String(error)}. ` +
    `The run continues, but the events of that feature may be missing.`;
  if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
    process.emitWarning(message, { code: COLLECTION_REPORT_FAILED_CODE });
    return;
  }
  console.warn(`${COLLECTION_REPORT_FAILED_CODE}: ${message}`);
}

type Clock = {
  now(): number;
};

const clock: Clock =
  typeof globalThis.performance?.now === "function"
    ? globalThis.performance
    : { now: () => Date.now() };

export interface RuntimeOptions {
  readonly dryRun?: boolean;
  /**
   * Where the run's report goes: called once for each line, without its line end. Defaults to `console.log`, so a caller
   * that captures the console sees the report as it always could. Pass a function that does nothing to print nothing.
   */
  readonly write?: (line: string) => void;
  /** The project root, an absolute path. Files in the report are written relative to it, and a code frame is read from it. */
  readonly root?: string;
  /** Where the step definition with this id is (`StepDefinition.id`), for a failure that has no frame of the project's. */
  readonly definitions?: (definitionId: string) => ViewLocation | undefined;
  /** How the report looks: see `createTerminalReport`. `attemptsAllowed` is `test.retries` plus one. */
  readonly terminal?: {
    readonly logs?: TerminalLogs;
    readonly stack?: "project" | "full";
    readonly color?: boolean;
    readonly attemptsAllowed?: number;
  };
}

type SuiteMode = "default" | "skip" | "only" | "concurrent";
type TestKind = "test" | "todo" | "pending";

interface SuiteNode {
  readonly title: string;
  mode: SuiteMode;
  readonly timeout?: number;
  readonly parent?: SuiteNode;
  readonly children: Array<SuiteChild>;
  readonly metadata?: SuiteMetadata;
  /** `beforeAll` hooks, run before the first test of the suite when any test beneath it runs. */
  readonly beforeAll: HookHandler[];
  /** `afterAll` hooks, run after the last test of the suite when its `beforeAll` hooks ran. */
  readonly afterAll: HookHandler[];
}

type SuiteChild =
  | { readonly kind: "suite"; readonly node: SuiteNode }
  | { readonly kind: "test"; readonly node: TestNode };

interface TestNode {
  readonly title: string;
  readonly timeout?: number;
  readonly handler?: () => void | Promise<void>;
  readonly mode: SuiteMode;
  readonly kind: TestKind;
  readonly reason?: string;
  /** A feature that failed to load: reported as failed whatever the focus, skip or mode. */
  readonly loadFailure?: Error;
  /**
   * The executor reports this scenario itself, with the events of a scenario that did not run (`skipped`, with the
   * reason), so the report prints it from them and the runtime prints nothing of its own.
   */
  readonly reportedByEvents?: boolean;
}

interface ExecutionContext {
  readonly skip: boolean;
  readonly focus: boolean;
  readonly path: readonly string[];
  /** The suites above the test, outermost first, for the headings of a scenario that has no events. */
  readonly suites: readonly SuiteNode[];
  /** What a `beforeAll` hook of a suite above threw: the tests beneath it are not set up, so each fails with it. */
  readonly setupFailure?: Error;
}

const asError = (value: unknown): Error => (value instanceof Error ? value : new Error(String(value)));

/**
 * The failures an error stands for: the errors it combines (its `cause`, when that is a list, as for the end of the
 * run and for several teardown hooks), each in turn, or the error itself.
 */
const failuresOf = (error: unknown): unknown[] => {
  const causes = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
  return Array.isArray(causes) && causes.length > 0 ? causes.flatMap(failuresOf) : [error];
};

/** `afterFeature` as the author writes it: `AfterFeature`. */
/** `{ attempts }` for a scenario that took more than one, for the report; nothing for one that took one. */
const attemptsOf = (outcome: ScenarioOutcome | undefined): { readonly attempts?: number } =>
  outcome !== undefined && outcome.attempts > 1 ? { attempts: outcome.attempts } : {};

/** `{ quarantine }` for a scenario a quarantine entry matched, for the report and the summary; nothing for one that none did. */
const quarantineOf = (outcome: ScenarioOutcome | undefined): { readonly quarantine?: NonNullable<ScenarioOutcome["quarantine"]> } =>
  outcome?.quarantine !== undefined ? { quarantine: outcome.quarantine } : {};

/** The outcome without a held marker: a failure that escaped the executor was not one the entry held. */
const withoutHold = (outcome: ScenarioOutcome | undefined): ScenarioOutcome | undefined =>
  outcome?.quarantine?.state === "held" ? (({ quarantine: _held, ...rest }) => rest)(outcome) : outcome;

/** `{ repeat }` for a scenario that was repeated, for the report; nothing for one that was not. */
const repeatOf = (outcome: ScenarioOutcome | undefined): { readonly repeat?: NonNullable<ScenarioOutcome["repeat"]> } =>
  outcome?.repeat !== undefined ? { repeat: outcome.repeat } : {};

/** A file as the report names it: relative to the project root, with forward slashes. */
const relativeFile = (root: string | undefined, file: string): string => createRelativiser(root)(file);

/** Reads a file the report names, relative to the project root, for a code frame. */
const sourceReader =
  (root: string) =>
  (file: string): string | undefined => {
    try {
      return readFileSync(resolvePath(root, file), "utf8");
    } catch {
      return undefined;
    }
  };

/** `Feature:` as the suite's metadata has it, without the colon. */
const keywordOf = (node: SuiteNode, fallback: string): string => {
  const keyword = node.metadata?.keyword?.trim().replace(/:\s*$/u, "");
  return keyword !== undefined && keyword.length > 0 ? keyword : fallback;
};

/**
 * The view of a scenario that raised no events, drawn from what the runtime knows: where it sits among the suites, how
 * it ended, and why. The outermost suite is the feature, a suite of the kind `rule` is a rule, and one of the kind
 * `scenarioOutline` is an outline; any other suite inside the feature is taken for a rule.
 */
function viewOfReport(result: ScenarioReport, suites: readonly SuiteNode[], error: ViewError | undefined): ScenarioView {
  const [first, ...inner] = suites;
  const outline = inner.find((node) => node.metadata?.kind === "scenarioOutline");
  const rule = inner.find((node) => node !== outline && node.metadata?.kind !== "examples");
  const attempts = result.attempts ?? 1;
  return {
    version: 1,
    feature: { keyword: first ? keywordOf(first, "Feature") : "Feature", name: redact(first?.title ?? "") },
    ...(rule ? { rule: { keyword: keywordOf(rule, "Rule"), name: redact(rule.title) } } : {}),
    ...(outline ? { outline: { keyword: keywordOf(outline, "Scenario Outline"), name: redact(outline.title) } } : {}),
    keyword: "Scenario",
    name: redact(result.name),
    tags: [],
    attempts: [
      {
        attempt: attempts - 1,
        status: result.status,
        ...(result.durationMs !== undefined ? { durationMs: result.durationMs } : {}),
        ...(result.reason !== undefined ? { reason: redact(result.reason) } : {}),
        items: [],
        ...(error ? { error } : {}),
        logs: [],
      },
    ],
    outcome: {
      status: result.status,
      attempts,
      ...(result.flaky ? { flaky: true as const } : {}),
      ...(result.repeat ? { repeat: result.repeat } : {}),
    },
  };
}

/** What a scenario is called when the views of a run are matched with its tests: its feature, its name, its row. */
function scenarioKey(feature: string, name: string, example?: number): string {
  return `${feature}\u0000${name}\u0000${example ?? ""}`;
}

/** How a view says its scenario ended. */
function viewStatus(view: ScenarioView): ScenarioStatus {
  const status = view.outcome?.status ?? view.attempts.at(-1)?.status ?? "passed";
  // A scenario still `running` when the report was written has not failed.
  return status === "running" ? "passed" : status;
}

const hookKindName = (kind: string): string => `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

/** True for a hook that ends something (`afterFeature`, `afterRule`, `afterAll`, `afterRun`), as the events name them. */
const endsSomething = (kind: string): boolean => kind.startsWith("after") || kind === "teardown";

type SuiteMetadata = {
  readonly kind?: "feature" | "rule" | "scenarioOutline" | "examples";
  readonly keyword?: string;
};

type SuiteFnWithMetadata = SuiteFn & {
  __withMetadata?: (metadata: SuiteMetadata | undefined, register: () => void) => void;
};

export function createCliRuntime(options: RuntimeOptions = {}): {
  readonly runtime: ExecutorRuntime;
  execute(): Promise<RuntimeSummary>;
} {
  const root: SuiteNode = {
    title: "(root)",
    mode: "default",
    children: [],
    beforeAll: [],
    afterAll: [],
  };
  const collectedCallbacks: Array<{
    readonly callback: (info: { readonly focused: boolean }) => void | Promise<void>;
    readonly source: CollectionSource | undefined;
  }> = [];
  let currentSuite = root;
  let hasFocusedBlock = false;
  let currentTestName: string | undefined;
  /** Set by `skipCurrentTest` while a test runs: the scenario ended skipped, and why. */
  let skippedCurrentTest: { readonly reason?: string } | undefined;
  /** Set by `reportOutcome` while a test runs: what the run concludes about the scenario, which a thrown error cannot say. */
  let reportedOutcome: ScenarioOutcome | undefined;

  const state = {
    total: 0,
    passed: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    inconclusive: 0,
    judgeError: 0,
    budgetExceeded: 0,
    flaky: 0,
    held: 0,
    success: true,
  };

  /** Read through a function: `skipCurrentTest` sets it while the handler runs, which control flow analysis cannot see. */
  const skipRequestedByCurrentTest = (): { readonly reason?: string } | undefined => skippedCurrentTest;
  /** Read through a function, for the same reason: `reportOutcome` sets it while the handler runs. */
  const outcomeReportedByCurrentTest = (): ScenarioOutcome | undefined => reportedOutcome;

  let pendingSuiteMetadata: SuiteMetadata | undefined;

  const assignMetadataHandler = (target: SuiteFn): SuiteFnWithMetadata => {
    const fn = target as SuiteFnWithMetadata;
    fn.__withMetadata = (metadata, register) => {
      const previous = pendingSuiteMetadata;
      pendingSuiteMetadata = metadata;
      try {
        register();
      } finally {
        pendingSuiteMetadata = previous;
      }
    };
    return fn;
  };


  function registerSuite(
    mode: SuiteMode,
    title: string,
    handler?: () => void,
    timeout?: number
  ): void {
    const metadata = pendingSuiteMetadata;
    const node: SuiteNode = {
      title,
      mode,
      ...(timeout !== undefined ? { timeout } : {}),
      ...(currentSuite === root ? {} : { parent: currentSuite }),
      children: [],
      beforeAll: [],
      afterAll: [],
      ...(metadata ? { metadata: { ...metadata } } : {}),
    };

    currentSuite.children.push({ kind: "suite", node });

    if (mode === "only") {
      hasFocusedBlock = true;
    }

    if (mode === "skip" || !handler) {
      return;
    }

    const previous = currentSuite;
    currentSuite = node;
    try {
      handler();
    } finally {
      currentSuite = previous;
    }
  }

  function registerTest(entry: {
    readonly title: string;
    readonly handler?: () => void | Promise<void>;
    readonly timeout?: number;
    readonly mode: SuiteMode;
    readonly kind: TestKind;
    readonly reason?: string;
    readonly loadFailure?: Error;
    readonly reportedByEvents?: boolean;
  }): void {
    const node: TestNode = {
      title: entry.title,
      mode: entry.mode,
      kind: entry.kind,
      ...(entry.handler ? { handler: entry.handler } : {}),
      ...(entry.timeout !== undefined ? { timeout: entry.timeout } : {}),
      ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
      ...(entry.loadFailure ? { loadFailure: entry.loadFailure } : {}),
      ...(entry.reportedByEvents ? { reportedByEvents: true } : {}),
    };

    if (node.mode === "only") {
      hasFocusedBlock = true;
    }
    currentSuite.children.push({ kind: "test", node });
  }

  const suiteDefault = assignMetadataHandler(((title: string, handler: () => void, timeout?: number) => {
    registerSuite("default", title, handler, timeout);
  }) as SuiteFn);

  const suiteSkip = assignMetadataHandler(((title: string, _handler: () => void, timeout?: number) => {
    registerSuite("skip", title, undefined, timeout);
  }) as SuiteFn);

  const suiteOnly = assignMetadataHandler(((title: string, handler: () => void, timeout?: number) => {
    registerSuite("only", title, handler, timeout);
  }) as SuiteFn);

  const suiteConcurrent = assignMetadataHandler(((title: string, handler: () => void, timeout?: number) => {
    registerSuite("concurrent", title, handler, timeout);
  }) as SuiteFn);

  suiteDefault.skip = suiteSkip;
  suiteDefault.only = suiteOnly;
  suiteDefault.concurrent = suiteConcurrent;

  suiteSkip.skip = suiteSkip;
  suiteSkip.only = suiteOnly;
  suiteSkip.concurrent = suiteConcurrent;

  suiteOnly.skip = suiteSkip;
  suiteOnly.only = suiteOnly;
  suiteOnly.concurrent = suiteConcurrent;

  suiteConcurrent.skip = suiteSkip;
  suiteConcurrent.only = suiteOnly;
  suiteConcurrent.concurrent = suiteConcurrent;

  const suite = suiteDefault;

  const testDefault = ((
    title: string,
    handler: () => void | Promise<void>,
    timeout?: number
  ) => {
    registerTest({
      title,
      handler,
      ...(timeout !== undefined ? { timeout } : {}),
      mode: "default",
      kind: "test",
    });
  }) as TestFn;

  // The executor registers a scenario it will not run this way (the tag filter, a skip mode) and reports it with events.
  const testSkip = ((title: string, _handler?: () => void, timeout?: number) => {
    registerTest({
      title,
      ...(timeout !== undefined ? { timeout } : {}),
      mode: "skip",
      kind: "test",
      reportedByEvents: true,
    });
  }) as TestFn;

  const testOnly = ((
    title: string,
    handler: () => void | Promise<void>,
    timeout?: number
  ) => {
    registerTest({
      title,
      handler,
      ...(timeout !== undefined ? { timeout } : {}),
      mode: "only",
      kind: "test",
    });
  }) as TestFn;

  const testConcurrent = ((
    title: string,
    handler: () => void | Promise<void>,
    timeout?: number
  ) => {
    registerTest({
      title,
      handler,
      ...(timeout !== undefined ? { timeout } : {}),
      mode: "concurrent",
      kind: "test",
    });
  }) as TestFn;

  testDefault.skip = testSkip;
  testDefault.only = testOnly;
  testDefault.concurrent = testConcurrent;

  testSkip.skip = testSkip;
  testSkip.only = testOnly;
  testSkip.concurrent = testConcurrent;

  testOnly.skip = testSkip;
  testOnly.only = testOnly;
  testOnly.concurrent = testConcurrent;

  testConcurrent.skip = testSkip;
  testConcurrent.only = testOnly;
  testConcurrent.concurrent = testConcurrent;

  testDefault.todo = (title: string, reason?: string) => {
    registerTest({
      title,
      mode: "skip",
      kind: "todo",
      ...(reason !== undefined ? { reason } : {}),
    });
  };

  testDefault.pending = (title: string, reason?: string) => {
    registerTest({
      title,
      mode: "skip",
      kind: "pending",
      ...(reason !== undefined ? { reason } : {}),
    });
  };

  // A scenario the executor will not run, with the reason it prints beside the skipped mark (D-117).
  testDefault.skipWithReason = (title: string, reason: string) => {
    registerTest({ title, mode: "skip", kind: "test", reason, reportedByEvents: true });
  };

  testSkip.todo = testDefault.todo;
  testSkip.pending = testDefault.pending;
  testOnly.todo = testDefault.todo;
  testOnly.pending = testDefault.pending;
  testConcurrent.todo = testDefault.todo;
  testConcurrent.pending = testDefault.pending;
  testSkip.skipWithReason = testDefault.skipWithReason;
  testOnly.skipWithReason = testDefault.skipWithReason;
  testConcurrent.skipWithReason = testDefault.skipWithReason;

  const test = testDefault;

  function invokeHook(handler: HookHandler): void {
    const outcome = handler();
    if (outcome && typeof (outcome as Promise<unknown>).then === "function") {
      void (outcome as Promise<unknown>).catch((error) => {
        console.error(error);
      });
    }
  }

  const runtime: ExecutorRuntime = {
    suite,
    test,
    // The report writes the terminal, so the executor may turn a step's console output into its log entries (D-134 item 5).
    ownsConsole: true,
    beforeAll(handler: HookHandler): void {
      currentSuite.beforeAll.push(handler);
    },
    afterAll(handler: HookHandler): void {
      currentSuite.afterAll.push(handler);
    },
    beforeEach(handler: HookHandler): void {
      invokeHook(handler);
    },
    afterEach(handler: HookHandler): void {
      invokeHook(handler);
    },
    currentTestName: () => currentTestName,
    // The executor calls it once the scenario's body has finished, when the scenario ended pending (`world.skip(reason)`,
    // a `requires` the environment does not meet, a pending step). The handler then returned normally, which would count
    // as passed: record that it was skipped, with the reason, as Vitest and Playwright show it. It does not throw: the
    // body is over, and runTest records the result.
    skipCurrentTest(reason?: string): void {
      if (currentTestName !== undefined) {
        skippedCurrentTest = reason !== undefined ? { reason } : {};
      }
    },
    // The executor calls it as the scenario ends, before its body throws or returns. A scenario a step ended with no
    // verdict throws like a failed one: this is how the runtime tells them apart and counts each under its own name.
    reportOutcome(outcome: ScenarioOutcome): void {
      if (currentTestName !== undefined) {
        reportedOutcome = outcome;
      }
    },
    loadFailure(title, error): void {
      registerSuite("default", title, () => {
        registerTest({ title, mode: "default", kind: "test", loadFailure: error });
      });
    },
    onCollected(callback, source): void {
      collectedCallbacks.push({ callback, source });
    },
  };

  async function execute(): Promise<RuntimeSummary> {
    const startedAt = clock.now();
    const reports: ScenarioReport[] = [];

    // The report: one block for each scenario, written when the scenario ends, from the events the executor emits for
    // it (`createScenarioViews`). A scenario that has no events (a feature that failed to load, a pending one the plan
    // declares, a dry run) is drawn from the runtime's own result instead, through the same renderer.
    const write = options.write ?? ((line: string) => console.log(line));
    const projectRoot = options.root;
    const terminal = createTerminalReport({
      write,
      ...(options.terminal?.color !== undefined ? { color: options.terminal.color } : {}),
      ...(options.terminal?.logs ? { logs: options.terminal.logs } : {}),
      ...(options.terminal?.stack ? { stack: options.terminal.stack } : {}),
      ...(options.terminal?.attemptsAllowed !== undefined ? { attemptsAllowed: options.terminal.attemptsAllowed } : {}),
      ...(projectRoot !== undefined ? { readSource: sourceReader(projectRoot) } : {}),
    });
    const errorContext: ErrorViewContext = {
      relative: (file) => relativeFile(projectRoot, file),
      redact,
      isFrameworkFile: isFrameworkStackFile,
    };
    /**
     * The scenarios the report has printed from events and no test has claimed yet. A test claims its own: the one that
     * ran under its title, in its feature. A skipped sibling the test reported on the way is not its own, so what the
     * test is told is printed is never settled by how many views were printed meanwhile.
     */
    const unclaimed: Array<{ readonly view: ScenarioView; readonly key: string }> = [];
    const stopViews = registerTestListener(
      createScenarioViews({
        ...(projectRoot !== undefined ? { root: projectRoot } : {}),
        ...(options.definitions ? { definitions: options.definitions } : {}),
        isFrameworkFile: isFrameworkStackFile,
        redact,
        onScenario: (view) => {
          // A scenario the executor skipped was never run by a test of its own: its test is marked `reportedByEvents`.
          if (view.outcome?.attempts !== 0) {
            unclaimed.push({ view, key: scenarioKey(view.feature.name, view.name, view.example?.index) });
          }
          terminal.scenario(view);
        },
      }),
      { name: "standalone terminal report" }
    );

    // An After hook of a feature, a rule, an outline or the process that throws belongs to no scenario, so the executor
    // reports it as an error event of the hook phase, with the hook and no scenario. That is where its kind and call site
    // are known: the error that reaches the suite's `afterAll` is only what the hook threw.
    const hookFailures: HookFailure[] = [];
    const stopListening = registerTestListener(
      {
        onError({ event }) {
          const hook = event.metadata?.["hook"] as HookDescriptor | undefined;
          if (event.phase !== "hook" || event.pickle !== undefined || hook === undefined || !endsSomething(hook.kind)) {
            return;
          }
          hookFailures.push({
            kind: hookKindName(hook.kind),
            ...(hook.name ? { name: hook.name } : {}),
            ...(hook.source ? { source: hook.source } : {}),
            error: asError(event.error),
          });
        },
      },
      { name: "standalone hook failures" }
    );

    // Everything is registered now, so whether anything is focused is known. Callbacks are how
    // the executor reports a feature where nothing runs, and a feature that another feature's
    // focus skips entirely. They run one at a time, in registration order, each awaited before
    // the next, so the order of those events does not depend on timing. A callback that throws
    // must not fail the run.
    for (const { callback, source } of collectedCallbacks) {
      try {
        await callback({ focused: hasFocusedBlock });
      } catch (error) {
        warnCollectionReportFailed(source, error);
      }
    }

    try {
      await runSuite(root, {
        skip: false,
        focus: false,
        path: [],
        suites: [],
      });
    } finally {
      stopListening();
      stopViews();
      terminal.end();
      // The console is the process's, and a process may run more than one project: put it back.
      releaseConsoleCapture();
    }

    const finishedAt = clock.now();
    const summary: RuntimeSummary = {
      total: state.total,
      passed: state.passed,
      failed: state.failed,
      skipped: state.skipped,
      pending: state.pending,
      inconclusive: state.inconclusive,
      judgeError: state.judgeError,
      budgetExceeded: state.budgetExceeded,
      flaky: state.flaky,
      held: state.held,
      durationMs: finishedAt - startedAt,
      success: state.success && hookFailures.length === 0,
      scenarios: reports,
      ...(hookFailures.length > 0 ? { hookFailures } : {}),
    };

    return summary;

    async function runSuite(node: SuiteNode, context: ExecutionContext): Promise<void> {
      const skip = context.skip || node.mode === "skip";
      const focus = context.focus || node.mode === "only";
      // The synthetic root is not part of a path; every other suite is, a top-level one (a feature) included.
      const suitePath = node === root ? context.path : [...context.path, node.title];

      // Every suite but the synthetic root, whatever its title: a feature may have no name, and it is in the path.
      const suites = node === root ? context.suites : [...context.suites, node];

      // Like the native runners, run a suite's hooks only when a test beneath it runs.
      const runHooks = node.beforeAll.length + node.afterAll.length > 0 && hasRunnableTest(node, skip, focus);

      // A suite whose `beforeAll` hooks failed still runs its tests, so each is reported (the executor fails a scenario
      // whose feature, rule or outline is not set up, before it runs a hook or a step of its own), and its `afterAll` hooks.
      // An outer suite's failure stays: what an inner one sets up rests on it.
      const setupFailure = context.setupFailure ?? (runHooks ? await invokeSetupHooks(node.beforeAll) : undefined);
      const inner: ExecutionContext = {
        skip,
        focus,
        path: suitePath,
        suites,
        ...(setupFailure ? { setupFailure } : {}),
      };

      for (const child of node.children) {
        if (child.kind === "suite") {
          await runSuite(child.node, inner);
          continue;
        }
        await runTest(child.node, suitePath, suites, skip, focus, setupFailure);
      }

      if (runHooks) {
        await invokeTeardownHooks(node.afterAll);
      }
    }

    /**
     * Runs the `beforeAll` hooks in registration order, all of them, and returns what the first to fail threw. The tests
     * beneath the suite are not set up then, and are failed with it (see `runTest`).
     */
    async function invokeSetupHooks(hooks: readonly HookHandler[]): Promise<Error | undefined> {
      let failure: Error | undefined;
      for (const hook of hooks) {
        try {
          await hook();
        } catch (error) {
          failure ??= asError(error);
        }
      }
      return failure;
    }

    /**
     * Runs the `afterAll` hooks in registration order, all of them. A failing one fails the run: the scenarios keep their
     * results, and each failure is listed in the summary. The executor has reported which hook failed (see the listener
     * above), and the error that reaches here is that hook's own, or a combination of failures: a hook and the teardown of
     * a fixture that ended with it, say. What was reported is not listed twice; every other error in it is listed as it is.
     */
    async function invokeTeardownHooks(hooks: readonly HookHandler[]): Promise<void> {
      for (const hook of hooks) {
        try {
          await hook();
        } catch (error) {
          const reported = new Set<unknown>(hookFailures.map((failure) => failure.error));
          for (const failure of failuresOf(error)) {
            if (!reported.has(failure)) {
              hookFailures.push({ error: asError(failure) });
            }
          }
        }
      }
    }

    /** True when `runTest` would run (not skip) at least one test beneath the suite. */
    function hasRunnableTest(node: SuiteNode, skipBranch: boolean, focusBranch: boolean): boolean {
      return node.children.some((child) => {
        if (child.kind === "suite") {
          return hasRunnableTest(
            child.node,
            skipBranch || child.node.mode === "skip",
            focusBranch || child.node.mode === "only"
          );
        }
        const test = child.node;
        if (test.kind === "todo" || test.kind === "pending" || !test.handler) {
          return false;
        }
        const skipDueToFocus = hasFocusedBlock && !focusBranch && test.mode !== "only";
        return !(skipBranch || test.mode === "skip" || skipDueToFocus);
      });
    }

    async function runTest(
      node: TestNode,
      ancestors: readonly string[],
      suites: readonly SuiteNode[],
      skipBranch: boolean,
      focusBranch: boolean,
      setupFailure: Error | undefined
    ): Promise<void> {
      const suitePath = [...ancestors];
      const fullPath = [...suitePath, node.title];
      const fullName = fullPath.join(" › ");
      /** Records the result, and prints it unless the events already did. */
      const record = (result: ScenarioReport): Promise<void> => {
        // A dry run resolves steps and raises no events, not even for a scenario the executor would have skipped.
        const reported = node.reportedByEvents === true && !options.dryRun;
        const own = reported || node.loadFailure !== undefined ? undefined : claimView(suites, node.title);
        return recordResult(result, {
          suites,
          printed: reported || own !== undefined,
          ...(own ? { view: own } : {}),
          loadFailure: node.loadFailure !== undefined,
        });
      };

      /** The view printed for this test's own scenario, if one was: matched by feature and title, each used once. */
      function claimView(owners: readonly SuiteNode[], title: string): ScenarioView | undefined {
        const feature = redact(owners[0]?.title ?? "");
        const redacted = redact(title);
        const candidates = new Set<string>([scenarioKey(feature, redacted)]);
        // A row of an outline is titled `<name> [Example <n> ...]`.
        const row = /^(.*) \[Example (\d+)(?: · .*)?\]$/su.exec(redacted);
        if (row) {
          candidates.add(scenarioKey(feature, row[1] as string, Number(row[2]) - 1));
        }
        const index = unclaimed.findIndex((entry) => candidates.has(entry.key));
        return index < 0 ? undefined : unclaimed.splice(index, 1)[0]?.view;
      }

      if (node.loadFailure) {
        // Not a scenario the user chose to run: focus, skip and dry run do not apply to it.
        await record({
          status: "failed",
          name: node.title,
          fullName,
          path: suitePath,
          durationMs: 0,
          error: node.loadFailure,
        });
        return;
      }

      if (node.kind === "todo" || node.kind === "pending") {
        await record({
          status: "pending",
          name: node.title,
          fullName,
          path: suitePath,
          ...(node.reason !== undefined ? { reason: node.reason } : {}),
        });
        return;
      }

      const skipDueToFocus = hasFocusedBlock && !focusBranch && node.mode !== "only";
      const shouldSkip = skipBranch || node.mode === "skip" || skipDueToFocus;

      // A scenario the executor declared skipped, with the reason it gave (`skipWithReason`: no-steps), stays skipped in a
      // dry run: it is not one the dry run would have run, and its reason is what it prints.
      const declaredSkip = node.kind === "test" && node.mode === "skip" && node.reason !== undefined;

      if (options.dryRun && !declaredSkip && (shouldSkip || !node.handler)) {
        await record({
          status: "pending",
          name: node.title,
          fullName,
          path: suitePath,
          reason: "dry run",
        });
        return;
      }

      if (shouldSkip || !node.handler) {
        await record({
          status: "skipped",
          name: node.title,
          fullName,
          path: suitePath,
          ...(node.reason !== undefined ? { reason: node.reason } : {}),
        });
        return;
      }

      const startedAt = clock.now();
      currentTestName = fullName;
      skippedCurrentTest = undefined;
      reportedOutcome = undefined;

      try {
        const result = node.handler();
        if (result && typeof (result as Promise<unknown>).then === "function") {
          await (result as Promise<unknown>);
        }
        const duration = clock.now() - startedAt;
        if (setupFailure) {
          // The suite was not set up, and the scenario still returned: nothing reported that. It is failed with the hook's error.
          await record({
            status: "failed",
            name: node.title,
            fullName,
            path: suitePath,
            durationMs: duration,
            error: setupFailure,
          });
          return;
        }
        // A scenario a quarantine entry holds returned normally: the executor did not fail its test, and asked a host that can
        // skip a running test to show it skipped. Here it has its own count (`held`), and keeps the status it had, which the
        // report printed from the events.
        const held = options.dryRun ? undefined : outcomeReportedByCurrentTest();
        if (held?.quarantine?.state === "held" && held.status !== "passed") {
          await record({
            status: held.status,
            name: node.title,
            fullName,
            path: suitePath,
            durationMs: duration,
            ...attemptsOf(held),
            ...repeatOf(held),
            ...quarantineOf(held),
          });
          return;
        }
        const skipped = skipRequestedByCurrentTest();
        if (skipped && !options.dryRun) {
          // `skipCurrentTest` is what the executor calls for a scenario that ended pending, and the outcome it reports
          // beside it says so: a pending scenario is counted as pending, not folded into `Skipped`.
          const pending = outcomeReportedByCurrentTest()?.status === "pending";
          await record({
            status: pending ? "pending" : "skipped",
            name: node.title,
            fullName,
            path: suitePath,
            durationMs: duration,
            ...(skipped.reason !== undefined ? { reason: skipped.reason } : {}),
          });
          return;
        }
        // In a dry run the registered handler only resolves steps (it never invokes step
        // handlers or hooks), so returning cleanly means every step resolved.
        const concluded = options.dryRun ? undefined : outcomeReportedByCurrentTest();
        await record({
          status: options.dryRun ? "pending" : "passed",
          name: node.title,
          fullName,
          path: suitePath,
          durationMs: duration,
          ...(options.dryRun ? { reason: "dry run" } : {}),
          ...(concluded?.flaky ? { flaky: true as const } : {}),
          ...attemptsOf(concluded),
          ...repeatOf(concluded),
          ...quarantineOf(concluded),
        });
      } catch (error) {
        const duration = clock.now() - startedAt;
        // A scenario that threw failed, unless the executor said a step ended it with no verdict.
        const reported = outcomeReportedByCurrentTest()?.status;
        await record({
          status: reported !== undefined && isNoVerdictStatus(reported) ? reported : "failed",
          name: node.title,
          fullName,
          path: suitePath,
          durationMs: duration,
          ...attemptsOf(outcomeReportedByCurrentTest()),
          ...repeatOf(outcomeReportedByCurrentTest()),
          // An error that reached here escaped the executor (a strict listener, the report of a skipped scenario), so nothing
          // held it: a held outcome's marker is not carried onto it, and the scenario counts as failed (D-129).
          ...quarantineOf(withoutHold(outcomeReportedByCurrentTest())),
          error: error instanceof Error ? error : new Error(String(error)),
        });
      } finally {
        currentTestName = undefined;
        skippedCurrentTest = undefined;
        reportedOutcome = undefined;
      }
    }

    async function recordResult(
      report: ScenarioReport,
      shown: {
        readonly suites: readonly SuiteNode[];
        readonly printed: boolean;
        /** The view the events printed for this scenario, when they did. */
        readonly view?: ScenarioView;
        readonly loadFailure: boolean;
      }
    ): Promise<void> {
      state.total += 1;
      // A scenario a quarantine entry holds keeps the status it had, and is counted as held instead of as what it would have
      // been: the run does not fail for it (D-129 item 2).
      const heldByQuarantine = report.quarantine?.state === "held" && isFailingStatus(report.status);
      if (heldByQuarantine) {
        state.held += 1;
      }
      switch (heldByQuarantine ? "held" : report.status) {
        case "passed":
          state.passed += 1;
          // A flaky scenario passed, so it is counted as passed too: the count says how many of them took a retry.
          if (report.flaky) {
            state.flaky += 1;
          }
          break;
        case "failed":
          state.failed += 1;
          state.success = false;
          break;
        case "skipped":
          state.skipped += 1;
          break;
        case "pending":
          state.pending += 1;
          break;
        case "inconclusive":
          state.inconclusive += 1;
          state.success = false;
          break;
        case "judge-error":
          state.judgeError += 1;
          state.success = false;
          break;
        case "budget-exceeded":
          state.budgetExceeded += 1;
          state.success = false;
          break;
        default:
          break;
      }

      reports.push(report);
      if (!shown.printed) {
        printWithoutEvents(report, shown.suites, shown.loadFailure);
      } else if (shown.view !== undefined && report.error !== undefined && !isFailingStatus(viewStatus(shown.view))) {
        // The scenario's view said it did not fail, and the test failed anyway: a listener rejected after the scenario
        // completed, or something else went wrong once the events were over. That error is in no block yet.
        terminal.failure(report.name, toViewError(report.error, errorContext));
      }
    }

    /**
     * A scenario that raised no events is drawn from what the runtime knows of it: its place in the suites, its status,
     * its reason and its error. The renderer lays it out as it lays out the others.
     */
    function printWithoutEvents(result: ScenarioReport, suites: readonly SuiteNode[], loadFailure: boolean): void {
      const error = result.error !== undefined ? toViewError(result.error, errorContext) : undefined;
      if (loadFailure && error !== undefined) {
        // A feature that could not load has no scenario to hang its error on: it is printed under its own name. Its
        // stack is the CLI's own, so the message and the code stand alone.
        const { location: _location, frames: _frames, ...named } = error;
        terminal.failure(result.name, { ...named, frames: [] });
        return;
      }
      terminal.scenario(viewOfReport(result, suites, error));
    }
  }

  return {
    runtime,
    async execute(): Promise<RuntimeSummary> {
      return execute();
    },
  };
}
