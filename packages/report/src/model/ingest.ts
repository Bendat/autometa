import type * as cm from "@cucumber/messages";

import {
  FEATURE_FAILURE_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
  HTTP_EXCHANGE_MEDIA_TYPE,
  RUN_MEDIA_TYPE,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  type RunRecord,
  type FeatureFailureRecord,
  type ScenarioOutcomeRecord,
} from "@autometa/messages";
import { namingRule, type NamedScenario } from "@autometa/project/pure";

import { CUCUMBER_HOOK_KINDS } from "./hooks.js";
import { labelsFromTags, scenarioKey } from "./identity.js";
import { isNotSelected } from "./not-selected.js";
import {
  SCENARIO_STATUSES,
  SEVERITY,
  emptyCounts,
  failsRun,
  isNoVerdict,
  type Attachment,
  type ErrorInfo,
  type FeatureInfo,
  type HookRes,
  type Outcome,
  type Run,
  type RunMeta,
  type ScenarioMark,
  type RunProblem,
  type Scenario,
  type ScenarioStatus,
  type Status,
  type StepDef,
  type StepRes,
  type TreeNode,
} from "./types.js";

/** The attachments whose time is kept: the ones a timeline places. */
const TIMED_MEDIA_TYPES: ReadonlySet<string> = new Set([HTTP_EXCHANGE_MEDIA_TYPE, ASSERTION_MEDIA_TYPE]);

const toMs = (
  time: { seconds: number | string; nanos: number } | undefined
): number =>
  time === undefined ? 0 : Number(time.seconds) * 1000 + time.nanos / 1e6;

/** Cucumber's step statuses, as the report's. Autometa never writes `UNDEFINED` or `AMBIGUOUS`; another writer might, and either one is a failure. */
const STEP_STATUS: Record<string, Status> = {
  PASSED: "passed",
  FAILED: "failed",
  PENDING: "pending",
  SKIPPED: "skipped",
  UNDEFINED: "failed",
  AMBIGUOUS: "failed",
  UNKNOWN: "unknown",
};

const isScenarioStatus = (value: unknown): value is ScenarioStatus =>
  (SCENARIO_STATUSES as readonly unknown[]).includes(value);

/** The worst status in a list. All-skipped is skipped; one skip among passes is passed. */
function rollUp(statuses: readonly Status[]): Status {
  if (statuses.length === 0) {
    return "skipped";
  }
  for (const status of SEVERITY) {
    if (!statuses.includes(status)) {
      continue;
    }
    if (status === "skipped" && statuses.some((other) => other !== "skipped")) {
      continue;
    }
    return status;
  }
  return "passed";
}

/** The attempt has finished and nothing follows it: a started attempt, or one a retry follows, is not where a run ended. */
const concluded = (attempt: Attempt): boolean => attempt.finishedAt !== undefined && !attempt.willBeRetried;

/** The status of one attempt: its record's, else the worst of its steps and hooks; unknown until it has concluded. */
function statusOfAttempt(attempt: Attempt): Status {
  if (!concluded(attempt)) {
    return "unknown";
  }
  return (
    attempt.outcome?.status ??
    rollUp([...attempt.steps.map((step) => step.status), ...attempt.hooks.map((hook) => hook.status)])
  );
}

/** The last attempt of a scenario that was not repeated: the highest attempt number, the later one of two equal. */
function lastAttemptOf(attempts: readonly Attempt[]): Attempt {
  let last = attempts[0] as Attempt;
  for (const attempt of attempts) {
    if (attempt.attempt >= last.attempt) {
      last = attempt;
    }
  }
  return last;
}

/**
 * The repetitions of a scenario, when it was repeated: undefined when it was not. A repetition is a run of attempts,
 * and a new one starts at attempt 0 (a retry of the same repetition has the next number). The scenario's status is
 * `failed` when any repetition failed, and otherwise the first that did not pass; this is the rule of `reduceRepetitions`
 * in `@autometa/executor`, which the report does not depend on, so keep the two in step. Its steps and error are those of
 * the first repetition with that status, or of the last when every one passed.
 */
function repetitionsOf(attempts: readonly Attempt[]): Repetitions | undefined {
  const groups: Attempt[][] = [];
  for (const attempt of attempts) {
    if (attempt.attempt === 0 || groups.length === 0) {
      groups.push([attempt]);
    } else {
      (groups[groups.length - 1] as Attempt[]).push(attempt);
    }
  }
  const planned = Math.max(0, ...attempts.map((attempt) => attempt.repeat?.of ?? 0));
  if (groups.length < 2 && planned < 2) {
    return undefined;
  }
  const ends = groups.map(lastAttemptOf);
  const statuses = ends.map(statusOfAttempt);
  const of = Math.max(planned, groups.length);
  // A skipped or pending repetition ends the scenario on purpose (the executor's `endsRepeating`); otherwise fewer than
  // planned means the run stopped between repetitions.
  const endedEarly = statuses.some((candidate) => candidate === "skipped" || candidate === "pending");
  // A repetition that started and has not concluded (the run stopped inside it, or between an attempt and its retry) counts
  // as one that did not run, whatever the others say.
  const unfinished = statuses.some((candidate) => candidate === "unknown");
  const incomplete = (groups.length < of && !endedEarly) || unfinished;
  const verdict: Status = statuses.includes("failed")
    ? "failed"
    : statuses.find((candidate) => candidate !== "passed") ?? "passed";
  // A failure cannot be undone by the repetitions that did not run, but a pass can: nothing is passed until every one ran.
  const status: Status = incomplete && verdict !== "failed" ? "unknown" : verdict;
  const passed = statuses.filter((candidate) => candidate === "passed").length;
  const failed = statuses.filter((candidate) => candidate === "failed").length;
  const shownAt = status === "passed" ? ends.length - 1 : statuses.indexOf(status);
  return {
    status,
    of,
    passed,
    failed,
    other: statuses.filter((candidate) => candidate !== "passed" && candidate !== "failed" && candidate !== "unknown")
      .length,
    attempts: attempts.length,
    incomplete,
    shown: ends[shownAt] as Attempt,
  };
}

interface AstStep {
  keyword: string;
  text: string;
  line: number | undefined;
  isBackground: boolean;
}

interface AstExamples {
  name: string;
  header: string[];
  rows: Map<string, { cells: string[]; line: number | undefined }>;
}

interface AstScenario {
  name: string;
  keyword: string;
  line: number | undefined;
  isOutline: boolean;
  examples: Map<string, AstExamples>;
  /** The rule the history key names (D-196): set only when another scenario of the feature has the name. */
  keyRule?: string | undefined;
}

/** What one `testCaseStarted` has gathered; turned into a `Scenario` when the stream is read to its end. */
interface Attempt {
  startedAtId: string;
  pickle: cm.Pickle;
  steps: StepRes[];
  stepIndex: Map<string, number>;
  hooks: HookRes[];
  hookIndex: Map<string, number>;
  attachments: string[];
  /** How many of its steps and hooks have started. */
  started: number;
  outcome: Outcome | undefined;
  startedAt: number;
  finishedAt: number | undefined;
  /** The attempt finished and another follows it (`testCaseFinished.willBeRetried`): it is not where the scenario ended. */
  willBeRetried: boolean;
  attempt: number;
  /** The repetition and how many were planned, from the scenario-outcome record of a repeated scenario's last attempt. */
  repeat: { index: number; of: number } | undefined;
  tags: string[];
}

/** How a repeated scenario's repetitions ended, from every repetition's last attempt (D-131 item 7). */
interface Repetitions {
  /** The scenario's status: failed when any repetition failed, else the first that did not pass, else passed. */
  status: Status;
  /** How many were planned: the record's `repeat.of`, else the ones that ran. */
  of: number;
  passed: number;
  failed: number;
  other: number;
  /** Attempts over every repetition. */
  attempts: number;
  /**
   * Fewer repetitions ran than were planned and none of them ended the scenario early (a skipped or pending one does): the
   * run was interrupted. The scenario has no final verdict, so it is not done and never passed.
   */
  incomplete: boolean;
  /** The attempt whose steps and error the scenario shows. */
  shown: Attempt;
}

interface HookDef {
  name: string | undefined;
  type: "before" | "after";
  hook: string | undefined;
  source: { uri: string; line: number | undefined } | undefined;
}

interface OpenRunHook {
  id: string;
  hookId: string;
  attachments: string[];
  failure: FeatureFailureRecord | undefined;
}

const errorOf = (result: cm.TestStepResult): ErrorInfo | undefined => {
  const message = result.exception?.message ?? result.message;
  if (message === undefined) {
    return undefined;
  }
  return {
    type: result.exception?.type,
    message,
    stack: result.exception?.stackTrace,
  };
};

const parseRecord = <T>(body: string): T | undefined => {
  try {
    return JSON.parse(body) as T;
  } catch {
    return undefined;
  }
};

/**
 * Reads a Cucumber Messages stream, as `autometa run --standalone --format messages` writes it,
 * into a `Run`. Feed envelopes in order with `push`, then call `finish`.
 *
 * What it takes from the stream and what it works out:
 * - A scenario's status is its scenario-outcome record's when it has one (the skip reason, the
 *   pending reason, and the three no-verdict statuses live only there); else it is the worst of
 *   its step and hook results.
 * - A scenario that ran more than once is one scenario: its last attempt.
 * - Hooks run for a whole feature or rule (`testRunHook*`) are kept only when they did not pass.
 */
export class RunReader {
  private readonly featureOrder: string[] = [];
  private readonly features = new Map<string, FeatureInfo>();
  private readonly astSteps = new Map<string, AstStep>();
  private readonly astScenarios = new Map<string, AstScenario>();
  private readonly astRules = new Map<string, string>();
  private readonly pickles = new Map<string, cm.Pickle>();
  private readonly pickleOrder: string[] = [];
  private readonly testCases = new Map<string, cm.TestCase>();
  private readonly attempts = new Map<string, Attempt>();
  private readonly stepDefs = new Map<string, StepDef>();
  private readonly hookDefs = new Map<string, HookDef>();
  private readonly attachments: Record<string, Attachment> = {};
  private readonly runAttachments: string[] = [];
  private readonly runHooks = new Map<string, OpenRunHook>();
  private readonly problems: RunProblem[] = [];
  private meta: RunMeta = {};
  /** From the run record, which `meta` has no field for. */
  private environment: string | undefined;
  private cli: string | undefined;
  private id = "";
  private startedAt = 0;
  private finishedAt: number | undefined;
  private finished = false;
  private success: boolean | undefined;
  private sequence = 0;

  push(envelope: cm.Envelope): void {
    if (envelope.meta) {
      this.readMeta(envelope.meta);
    } else if (envelope.gherkinDocument) {
      this.indexDocument(envelope.gherkinDocument);
    } else if (envelope.pickle) {
      this.pickles.set(envelope.pickle.id, envelope.pickle);
      this.pickleOrder.push(envelope.pickle.id);
    } else if (envelope.stepDefinition) {
      this.readStepDefinition(envelope.stepDefinition);
    } else if (envelope.hook) {
      this.readHook(envelope.hook);
    } else if (envelope.testRunStarted) {
      this.startedAt = toMs(envelope.testRunStarted.timestamp);
      this.id = envelope.testRunStarted.id ?? "";
    } else if (envelope.testCase) {
      this.testCases.set(envelope.testCase.id, envelope.testCase);
    } else if (envelope.testCaseStarted) {
      this.startAttempt(envelope.testCaseStarted);
    } else if (envelope.testStepStarted) {
      this.startStep(envelope.testStepStarted);
    } else if (envelope.testStepFinished) {
      this.readStep(envelope.testStepFinished);
    } else if (envelope.attachment) {
      this.readAttachment(envelope.attachment);
    } else if (envelope.testCaseFinished) {
      const attempt = this.attempts.get(
        envelope.testCaseFinished.testCaseStartedId
      );
      if (attempt) {
        attempt.finishedAt = toMs(envelope.testCaseFinished.timestamp);
        attempt.willBeRetried = envelope.testCaseFinished.willBeRetried === true;
      }
    } else if (envelope.testRunHookStarted) {
      this.runHooks.set(envelope.testRunHookStarted.id, {
        id: envelope.testRunHookStarted.id,
        hookId: envelope.testRunHookStarted.hookId,
        attachments: [],
        failure: undefined,
      });
    } else if (envelope.testRunHookFinished) {
      this.finishRunHook(envelope.testRunHookFinished);
    } else if (envelope.testRunFinished) {
      this.finishedAt = toMs(envelope.testRunFinished.timestamp);
      this.finished = true;
      this.success = envelope.testRunFinished.success;
    }
  }

  private readMeta(meta: cm.Meta): void {
    const runtime = `${meta.runtime?.name ?? ""} ${
      meta.runtime?.version ?? ""
    }`.trim();
    const implementation = meta.implementation
      ? `${meta.implementation.name} ${meta.implementation.version}`.trim()
      : undefined;
    this.meta = {
      implementation,
      runtime: runtime || undefined,
      os: meta.os?.name,
      cpu: meta.cpu?.name,
      ci: meta.ci && {
        name: meta.ci.name,
        url: meta.ci.url,
        buildNumber: meta.ci.buildNumber,
        remote: meta.ci.git?.remote,
        revision: meta.ci.git?.revision,
        branch: meta.ci.git?.branch,
      },
    };
  }

  private readStepDefinition(definition: cm.StepDefinition): void {
    const location = definition.sourceReference?.location;
    this.stepDefs.set(definition.id, {
      id: definition.id,
      expression: definition.pattern.source,
      type: definition.pattern.type,
      uri: definition.sourceReference?.uri,
      line: location?.line,
    });
  }

  private readHook(hook: cm.Hook): void {
    const uri = hook.sourceReference?.uri;
    this.hookDefs.set(hook.id, {
      name: hook.name,
      type: String(hook.type).startsWith("BEFORE") ? "before" : "after",
      hook: CUCUMBER_HOOK_KINDS[String(hook.type)],
      source: uri
        ? { uri, line: hook.sourceReference?.location?.line }
        : undefined,
    });
  }

  // ---- the Gherkin document: the feature tree ------------------------------------------------

  private indexDocument(document: cm.GherkinDocument): void {
    const feature = document.feature;
    if (!feature || document.uri === undefined) {
      return;
    }
    const uri = document.uri;
    const indexSteps = (
      steps: readonly cm.Step[],
      isBackground: boolean
    ): void => {
      for (const step of steps) {
        this.astSteps.set(step.id, {
          keyword: step.keyword,
          text: step.text,
          line: step.location.line,
          isBackground,
        });
      }
    };
    const backgroundOf = (
      background: cm.Background
    ): NonNullable<TreeNode["background"]> => {
      indexSteps(background.steps, true);
      return {
        name: background.name,
        steps: background.steps.map((step) => ({
          keyword: step.keyword,
          text: step.text,
          line: step.location.line,
        })),
      };
    };
    const scenarioNode = (
      scenario: cm.Scenario,
      ruleName: string | undefined
    ): TreeNode => {
      indexSteps(scenario.steps, false);
      const isOutline = scenario.examples.length > 0;
      const keyword = scenario.keyword.trim() || "Scenario";
      const ast: AstScenario = {
        name: scenario.name,
        keyword,
        line: scenario.location.line,
        isOutline,
        examples: new Map(),
        keyRule: namingRule({ name: scenario.name, rule: ruleName }, named),
      };
      this.astScenarios.set(scenario.id, ast);
      if (ruleName !== undefined) {
        this.astRules.set(scenario.id, ruleName);
      }
      const tags = scenario.tags.map((tag) => tag.name);
      const node: TreeNode = {
        id: scenario.id,
        kind: isOutline ? "outline" : "scenario",
        name: scenario.name,
        keyword,
        line: scenario.location.line,
        tags,
        children: [],
        uri,
      };
      for (const examples of scenario.examples) {
        const header = (examples.tableHeader?.cells ?? []).map(
          (cell) => cell.value
        );
        const astExamples: AstExamples = {
          name: examples.name,
          header,
          rows: new Map(),
        };
        ast.examples.set(examples.id, astExamples);
        const examplesNode: TreeNode = {
          id: examples.id,
          kind: "examples",
          name: examples.name || "Examples",
          keyword: "Examples",
          line: examples.location.line,
          tags: examples.tags.map((tag) => tag.name),
          children: [],
          uri,
        };
        for (const row of examples.tableBody) {
          const cells = row.cells.map((cell) => cell.value);
          astExamples.rows.set(row.id, { cells, line: row.location.line });
          examplesNode.children.push({
            id: row.id,
            kind: "scenario",
            name: header
              .map((name, at) => `${name}=${cells[at] ?? ""}`)
              .join(", "),
            keyword: "Example",
            line: row.location.line,
            tags: [],
            children: [],
            uri,
          });
        }
        node.children.push(examplesNode);
      }
      return node;
    };

    const tree: TreeNode = {
      id: `f:${uri}`,
      kind: "feature",
      name: feature.name,
      keyword: feature.keyword.trim() || "Feature",
      line: feature.location.line,
      tags: feature.tags.map((tag) => tag.name),
      description: feature.description.trim() || undefined,
      children: [],
      uri,
    };
    // Every scenario of the document, not only the ones that ran: a key does not depend on the selection.
    const named = feature.children.flatMap((child): NamedScenario[] =>
      child.rule
        ? child.rule.children.flatMap((inner) =>
            inner.scenario ? [{ name: inner.scenario.name, rule: child.rule?.name }] : []
          )
        : child.scenario
          ? [{ name: child.scenario.name }]
          : []
    );
    for (const child of feature.children) {
      if (child.background) {
        tree.background = backgroundOf(child.background);
      } else if (child.scenario) {
        tree.children.push(scenarioNode(child.scenario, undefined));
      } else if (child.rule) {
        const rule = child.rule;
        const ruleNode: TreeNode = {
          id: rule.id,
          kind: "rule",
          name: rule.name,
          keyword: "Rule",
          line: rule.location.line,
          tags: rule.tags.map((tag) => tag.name),
          description: rule.description.trim() || undefined,
          children: [],
          uri,
        };
        for (const inner of rule.children) {
          if (inner.background) {
            ruleNode.background = backgroundOf(inner.background);
          } else if (inner.scenario) {
            ruleNode.children.push(scenarioNode(inner.scenario, rule.name));
          }
        }
        tree.children.push(ruleNode);
      }
    }
    const previous = this.features.get(uri);
    if (!previous) {
      this.featureOrder.push(uri);
    }
    this.features.set(uri, {
      idx: previous?.idx ?? this.featureOrder.length - 1,
      uri,
      name: feature.name,
      description: tree.description,
      tags: tree.tags,
      tree,
    });
  }

  /** A feature the stream has pickles for but no document (it could not be read): a flat list of its scenarios. */
  private synthesizeFeature(uri: string): FeatureInfo {
    const idx = this.featureOrder.length;
    this.featureOrder.push(uri);
    const name = uri.split("/").pop() ?? uri;
    const info: FeatureInfo = {
      idx,
      uri,
      name,
      tags: [],
      tree: {
        id: `f:${uri}`,
        kind: "feature",
        name,
        keyword: "Feature",
        tags: [],
        children: [],
        uri,
      },
    };
    this.features.set(uri, info);
    return info;
  }

  // ---- test cases ----------------------------------------------------------------------------

  private startAttempt(started: cm.TestCaseStarted): void {
    const testCase = this.testCases.get(started.testCaseId);
    const pickle = testCase && this.pickles.get(testCase.pickleId);
    if (!testCase || !pickle) {
      return;
    }
    const attempt: Attempt = {
      startedAtId: started.id,
      pickle,
      steps: [],
      stepIndex: new Map(),
      hooks: [],
      hookIndex: new Map(),
      attachments: [],
      started: 0,
      outcome: undefined,
      startedAt: toMs(started.timestamp),
      finishedAt: undefined,
      willBeRetried: false,
      attempt: started.attempt,
      repeat: undefined,
      tags: pickle.tags.map((tag) => tag.name),
    };
    for (const testStep of testCase.testSteps) {
      if (testStep.pickleStepId !== undefined) {
        const pickleStep = pickle.steps.find(
          (step) => step.id === testStep.pickleStepId
        );
        if (!pickleStep) {
          continue;
        }
        const ast = pickleStep.astNodeIds
          .map((id) => this.astSteps.get(id))
          .find((step) => step !== undefined);
        const argument = pickleStep.argument;
        attempt.stepIndex.set(testStep.id, attempt.steps.length);
        attempt.steps.push({
          id: testStep.id,
          keyword: ast?.keyword ?? "",
          text: pickleStep.text,
          line: ast?.line,
          isBackground: ast?.isBackground ?? false,
          status: "unknown",
          durationMs: 0,
          docString: argument?.docString && {
            content: argument.docString.content,
            mediaType: argument.docString.mediaType,
          },
          dataTable: argument?.dataTable?.rows.map((row) =>
            row.cells.map((cell) => cell.value)
          ),
          stepDefId: testStep.stepDefinitionIds?.[0],
          attachments: [],
        });
      } else if (testStep.hookId !== undefined) {
        const hook = this.hookDefs.get(testStep.hookId);
        attempt.hookIndex.set(testStep.id, attempt.hooks.length);
        attempt.hooks.push({
          id: testStep.id,
          name:
            hook?.name ??
            (hook?.source
              ? `at ${hook.source.uri}:${hook.source.line ?? 1}`
              : "hook"),
          type: hook?.type ?? "before",
          ...(hook?.hook === undefined ? {} : { hook: hook.hook }),
          status: "unknown",
          durationMs: 0,
          source: hook?.source,
          attachments: [],
        });
      }
    }
    this.attempts.set(started.id, attempt);
  }

  private startStep(started: cm.TestStepStarted): void {
    const attempt = this.attempts.get(started.testCaseStartedId);
    if (!attempt) {
      return;
    }
    const stepAt = attempt.stepIndex.get(started.testStepId);
    const hookAt = attempt.hookIndex.get(started.testStepId);
    const item =
      stepAt !== undefined ? attempt.steps[stepAt] : hookAt !== undefined ? attempt.hooks[hookAt] : undefined;
    if (item) {
      item.startedAt = toMs(started.timestamp);
      item.order = attempt.started;
      attempt.started += 1;
    }
  }

  private readStep(finished: cm.TestStepFinished): void {
    const attempt = this.attempts.get(finished.testCaseStartedId);
    if (!attempt) {
      return;
    }
    const result = finished.testStepResult;
    const status = STEP_STATUS[result.status] ?? "unknown";
    const durationMs = toMs(result.duration);
    const stepAt = attempt.stepIndex.get(finished.testStepId);
    if (stepAt !== undefined) {
      const step = attempt.steps[stepAt];
      if (step) {
        step.status = status;
        step.durationMs = durationMs;
        step.error = status === "failed" ? errorOf(result) : undefined;
      }
      return;
    }
    const hookAt = attempt.hookIndex.get(finished.testStepId);
    const hook = hookAt === undefined ? undefined : attempt.hooks[hookAt];
    if (hook) {
      hook.status = status;
      hook.durationMs = durationMs;
      hook.error = status === "failed" ? errorOf(result) : undefined;
    }
  }

  private readAttachment(attachment: cm.Attachment): void {
    if (attachment.testRunHookStartedId !== undefined) {
      const hook = this.runHooks.get(attachment.testRunHookStartedId);
      if (attachment.mediaType === FEATURE_FAILURE_MEDIA_TYPE) {
        const record = parseRecord<FeatureFailureRecord>(attachment.body);
        if (hook && record) {
          hook.failure = record;
        }
      } else if (hook) {
        hook.attachments.push(this.addAttachment(attachment));
      }
      return;
    }
    if (attachment.testCaseStartedId === undefined) {
      // The run's own record says where it ran: it is data about the run, not something to open.
      if (attachment.mediaType === RUN_MEDIA_TYPE) {
        const record = parseRecord<RunRecord>(attachment.body);
        if (typeof record?.environment === "string") {
          this.environment = record.environment;
          this.cli = typeof record.cli === "string" ? record.cli : undefined;
        }
        return;
      }
      this.runAttachments.push(this.addAttachment(attachment));
      return;
    }
    const attempt = this.attempts.get(attachment.testCaseStartedId);
    if (!attempt) {
      return;
    }
    const stepAt =
      attachment.testStepId === undefined
        ? undefined
        : attempt.stepIndex.get(attachment.testStepId);
    const hookAt =
      attachment.testStepId === undefined
        ? undefined
        : attempt.hookIndex.get(attachment.testStepId);
    if (
      attachment.mediaType === SCENARIO_OUTCOME_MEDIA_TYPE &&
      stepAt === undefined &&
      hookAt === undefined
    ) {
      const record = parseRecord<ScenarioOutcomeRecord>(attachment.body);
      if (record && isScenarioStatus(record.status)) {
        attempt.outcome = {
          status: record.status,
          reason: record.reason,
          ...(record.quarantine ? { quarantine: record.quarantine } : {}),
        };
      }
      if (record?.repeat && Number.isInteger(record.repeat.index) && Number.isInteger(record.repeat.of)) {
        attempt.repeat = { index: record.repeat.index, of: record.repeat.of };
      }
      return;
    }
    const id = this.addAttachment(attachment);
    const step = stepAt === undefined ? undefined : attempt.steps[stepAt];
    const hook = hookAt === undefined ? undefined : attempt.hooks[hookAt];
    (step?.attachments ?? hook?.attachments ?? attempt.attachments).push(id);
  }

  private addAttachment(attachment: cm.Attachment): string {
    this.sequence += 1;
    const id = `a${this.sequence}`;
    this.attachments[id] = {
      id,
      mediaType: attachment.mediaType,
      fileName: attachment.fileName,
      body: attachment.body,
      base64: attachment.contentEncoding === "BASE64",
      ...(TIMED_MEDIA_TYPES.has(attachment.mediaType) && attachment.timestamp
        ? { at: toMs(attachment.timestamp) }
        : {}),
    };
    return id;
  }

  private finishRunHook(finished: cm.TestRunHookFinished): void {
    const open = this.runHooks.get(finished.testRunHookStartedId);
    const status = STEP_STATUS[finished.result.status] ?? "unknown";
    if (!open || status === "passed" || status === "skipped") {
      return;
    }
    const hook = this.hookDefs.get(open.hookId);
    const error = errorOf(finished.result);
    this.problems.push({
      id: open.id,
      name:
        hook?.name ??
        (hook?.source
          ? `at ${hook.source.uri}:${hook.source.line ?? 1}`
          : "hook"),
      status,
      message: open.failure?.message ?? error?.message,
      code: open.failure?.code,
      uri: open.failure?.uri,
      node: open.failure?.node,
      source: hook?.source,
      stack: error?.stack,
    });
  }

  // ---- the end of the stream -----------------------------------------------------------------

  /** The run. Call it once, after the last envelope. */
  finish(): Run {
    const built = this.buildScenarios();
    // Keys were dealt over all of them, so one the filter left out changes no other scenario's key.
    const scenarios = built.filter((scenario) => !isNotSelected(scenario));
    const leftOut = new Set(built.filter(isNotSelected).map((scenario) => scenario.astId));
    const totals = emptyCounts();
    const stepTotals = emptyCounts();
    for (const scenario of scenarios) {
      totals[scenario.done ? scenario.status : "unknown"] += 1;
      for (const step of scenario.steps) {
        // What a quarantine entry holds (a failure, or a step that ended with no verdict) is not one of the run's
        // failed steps; the step itself keeps its status.
        stepTotals[
          scenario.status === "held" && failsRun(step.status)
            ? "held"
            : step.status
        ] += 1;
      }
    }
    const byAst = new Map(
      scenarios.map((scenario) => [scenario.astId, scenario.key])
    );
    const features = this.featureOrder.map(
      (uri) => this.features.get(uri) as FeatureInfo
    );
    for (const feature of features) {
      const link = (node: TreeNode): void => {
        if (node.kind === "scenario") {
          node.scenarioKey = byAst.get(node.id);
          if (leftOut.has(node.id)) {
            node.notSelected = true;
          }
        }
        node.children.forEach(link);
      };
      link(feature.tree);
    }
    const last = scenarios.reduce(
      (latest, scenario) =>
        Math.max(latest, scenario.startedAt + scenario.durationMs),
      this.startedAt
    );
    return {
      v: 1,
      id: this.id,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      durationMs: (this.finishedAt ?? last) - this.startedAt,
      finished: this.finished,
      success: this.success,
      meta: {
        ...this.meta,
        ...(this.environment === undefined ? {} : { environment: this.environment }),
        ...(this.cli === undefined ? {} : { cli: this.cli }),
      },
      features,
      scenarios: scenarios.map(({ astId: _astId, ...scenario }) => scenario),
      stepDefs: [...this.stepDefs.values()],
      attachments: this.attachments,
      runAttachments: this.runAttachments,
      problems: this.problems,
      totals,
      stepTotals,
    };
  }

  /**
   * One scenario per pickle: its last attempt, with the attempts counted. A scenario that was repeated has one test case
   * for each repetition (D-131 item 6): it is still one scenario, with the verdict over its repetitions and the steps of
   * the first one that did not pass.
   */
  private buildScenarios(): (Scenario & { astId: string })[] {
    const byPickle = new Map<string, Attempt[]>();
    for (const attempt of this.attempts.values()) {
      const id = attempt.pickle.id;
      byPickle.set(id, [...(byPickle.get(id) ?? []), attempt]);
    }
    const taken = new Map<string, number>();
    const out: (Scenario & { astId: string })[] = [];
    for (const pickleId of this.pickleOrder) {
      const attempts = byPickle.get(pickleId);
      if (!attempts) {
        continue;
      }
      const repetitions = repetitionsOf(attempts);
      const attempt = repetitions?.shown ?? lastAttemptOf(attempts);
      // A repeated scenario's entry is on one repetition's record, which need not be the one shown.
      const quarantine =
        attempt.outcome?.quarantine ??
        attempts.map((each) => each.outcome?.quarantine).filter(Boolean).pop();
      out.push(
        this.scenarioOf(attempt, attempts.length, taken, quarantine, repetitions)
      );
    }
    return out;
  }

  private scenarioOf(
    attempt: Attempt,
    attempts: number,
    taken: Map<string, number>,
    quarantine: Outcome["quarantine"],
    repetitions?: Repetitions
  ): Scenario & { astId: string } {
    const pickle = attempt.pickle;
    const scenarioId = pickle.astNodeIds[0] ?? "";
    const rowId = pickle.astNodeIds[1];
    const ast = this.astScenarios.get(scenarioId);
    let params: Record<string, string> | undefined;
    let examplesName: string | undefined;
    let rowLine: number | undefined;
    if (rowId !== undefined && ast) {
      for (const examples of ast.examples.values()) {
        const row = examples.rows.get(rowId);
        if (row) {
          params = Object.fromEntries(
            examples.header.map((name, at) => [name, row.cells[at] ?? ""])
          );
          examplesName = examples.name;
          rowLine = row.line;
        }
      }
    }
    const baseName = ast?.name ?? pickle.name;
    const base = scenarioKey(pickle.uri, baseName, attempt.tags, params, ast?.keyRule);
    // Two scenarios of one file can share a name: the later ones take a suffix so keys stay unique.
    const seen = taken.get(base) ?? 0;
    taken.set(base, seen + 1);
    const key = seen === 0 ? base : `${base}~${seen + 1}`;
    const feature =
      this.features.get(pickle.uri) ?? this.synthesizeFeature(pickle.uri);
    const astId = rowId ?? scenarioId;
    if (!ast) {
      feature.tree.children.push({
        id: astId,
        kind: "scenario",
        name: pickle.name,
        keyword: "Scenario",
        tags: attempt.tags,
        children: [],
        uri: pickle.uri,
      });
    }
    const { labels, links } = labelsFromTags(attempt.tags);
    // A repeated scenario is done when every repetition is: one that has not finished leaves its status unknown.
    const done =
      concluded(attempt) && repetitions?.status !== "unknown" && repetitions?.incomplete !== true;
    // A repeated scenario's status is the verdict over its repetitions, not the one it shows.
    const ended: Status = repetitions?.status ?? statusOfAttempt(attempt);
    // The run's own rule (D-129 item 2): an entry holds what would have failed the run, and that counts as held, not as
    // what it would have been. A held scenario that passed (on a retry) is passed.
    const status: Status =
      done && quarantine?.state === "held" && failsRun(ended) ? "held" : ended;
    // A scenario that ended with no verdict ends on a step Cucumber must call FAILED (there is no
    // other status that stops a run). The report shows that step with the scenario's own status, and
    // the reason from the outcome record, not as a failure with an error.
    const noVerdict =
      done &&
      attempt.outcome !== undefined &&
      isNoVerdict(attempt.outcome.status);
    const steps = noVerdict
      ? attempt.steps.map((step, at) =>
          at ===
          attempt.steps.findIndex((candidate) => candidate.status === "failed")
            ? {
                ...step,
                status: attempt.outcome?.status ?? step.status,
                error: undefined,
              }
            : step
        )
      : attempt.steps;
    const failed = noVerdict
      ? undefined
      : attempt.steps.find((step) => step.status === "failed") ??
        attempt.hooks.find((hook) => hook.status === "failed");
    const passedOnRetry = done && status === "passed" && attempts > 1;
    const marks: ScenarioMark[] = repetitions
      ? [
          {
            kind: "repeated",
            of: repetitions.of,
            passed: repetitions.passed,
            failed: repetitions.failed,
            other: repetitions.other,
            attempts: repetitions.attempts,
            incomplete: repetitions.incomplete,
          },
        ]
      : passedOnRetry
        ? [{ kind: "passed-on-retry", attempts }]
        : [];
    // The entry of the quarantine file that matched the scenario. Its failed step stays failed here, as it does in
    // Messages: the scenario's status is `held`, and the mark says why.
    if (quarantine) {
      marks.push({ kind: "quarantined", ...quarantine });
    }
    return {
      key,
      id: attempt.startedAtId,
      name: pickle.name,
      outlineName: ast?.isOutline ? ast.name : undefined,
      keyword: ast?.isOutline ? "Scenario Outline" : ast?.keyword ?? "Scenario",
      uri: pickle.uri,
      line: rowLine ?? ast?.line ?? 0,
      featureIdx: feature.idx,
      ruleName: this.astRules.get(scenarioId),
      examplesName,
      params,
      tags: attempt.tags,
      status,
      startedAt: attempt.startedAt,
      durationMs: done
        ? (attempt.finishedAt ?? attempt.startedAt) - attempt.startedAt
        : 0,
      attempt: attempt.attempt,
      done,
      outcome: attempt.outcome,
      marks,
      attachments: attempt.attachments,
      steps,
      hooks: attempt.hooks,
      error: failed?.error,
      labels,
      links,
      astId,
    };
  }
}

/** The run in a list of envelopes. */
export function readRun(envelopes: Iterable<cm.Envelope>): Run {
  const reader = new RunReader();
  for (const envelope of envelopes) {
    reader.push(envelope);
  }
  return reader.finish();
}
