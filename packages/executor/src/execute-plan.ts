import type { ExecutorConfig } from "@autometa/config";
import type { ExecutionMode, ScopeExecutionAdapter } from "@autometa/scopes";
import type {
  FeatureNode,
  RuleNode,
  ScenarioExecution,
  ScenarioNode,
  ScenarioOutlineNode,
  ScenarioOutlineExample,
  TestPlan,
} from "@autometa/test-builder";
import { getEventEmitter, isStrictListenerFailure, TestStatus } from "@autometa/events";
import type {
  ScenarioEventStatus,
  ScenarioOutcome,
  ScenarioSkipReason,
  TestStatus as TestStatusValue,
} from "@autometa/events";
import { isDiagnosticError, isGherkinStepError } from "@autometa/errors";

import { captureConsoleFor, isConsoleCaptured } from "./console-capture";
import { createTagGate, type TagGate } from "./tag-filter";
import { resolveModeFromTags, selectSuiteByMode, selectTestByMode } from "./modes";
import { SkipPlan, type SlotState } from "./skipped-events";
import { resolveTimeout, withTimeout } from "./timeouts";
import { assertRepeatHasTimeout, assertRetriesHaveTimeout, resolveRepeat, resolveRetries } from "./run-options";
import { countRepetitions, endsRepeating, reduceRepetitions, type RepetitionResult } from "./repeat";
import { thrownValueOf } from "./thrown-value";
import { waitForAttemptCleanup } from "./attempt-cleanup";
import { createAttemptExecution, endAttempt } from "./attempt-guard";
import { runScenarioExecution } from "./scenario-runner";
import { endSignalOf } from "./scenario-end";
import { hostStepsOf } from "./host-steps";
import { ScopeLifecycle } from "./scope-lifecycle";
import type { ExecutorRuntime, SuiteFn } from "./types";
import { createFeatureRef, createRuleRef, requirePickle } from "./events";
import { isDryRunEnabled, runScenarioDryRun } from "./dry-run";
import { hasHostEnd, runHostEnd } from "./host-end";
import type { QuarantineHold } from "@autometa/project/pure";
import {
  applyQuarantine,
  createQuarantineLookup,
  heldLine,
  heldSkipReason,
  isStrictEnabled,
  unneededLine,
  type QuarantineLookup,
} from "./quarantine";

export interface ExecuteFeatureOptions<World> {
  readonly plan: TestPlan<World>;
  readonly adapter: ScopeExecutionAdapter<World>;
  readonly runtime: ExecutorRuntime;
  readonly config: ExecutorConfig;
  /**
   * Resolve every step without invoking step handlers, hooks or lifecycle events.
   * Undefined and ambiguous steps fail the scenario. Defaults to the `AUTOMETA_DRY_RUN`
   * environment variable so spawned native runners (vitest/jest/playwright) honour `--dry-run`.
   */
  readonly dryRun?: boolean;
  /**
   * The entries of the quarantine file that hold in this feature (`FeatureEntry.quarantine`, D-128). A scenario they name
   * runs as any other; if it would fail the run, the entry holds it instead, and if it passes, the run says the entry
   * can go (`AM7005`, a failure under `AUTOMETA_STRICT`). Empty or absent: nothing is quarantined. A dry run applies none.
   */
  readonly quarantine?: readonly QuarantineHold[];
}

type SuiteMetadata = {
  readonly kind?: "feature" | "rule" | "scenarioOutline" | "examples";
  readonly keyword?: string;
  /** A feature's file, as the plan names it. */
  readonly uri?: string;
};

type SuiteFnWithMetadata = SuiteFn & {
  __withMetadata?: (metadata: SuiteMetadata | undefined, register: () => void) => void;
};

/**
 * What a runtime is told about a scenario's test when it registers it, through `test.__withMetadata` (as `suite` has its
 * own): the scenario's kind, its compiled id, its outline's id for an outline's row, and its tags, the feature's, rule's
 * and examples' included. A runtime that schedules tests itself (a load's) reads them without running the test. Internal,
 * and optional: a runtime without it registers the test as before.
 */
export type TestMetadata = {
  readonly kind: "scenario" | "example";
  readonly pickleId: string;
  readonly outlineId?: string;
  readonly tags: readonly string[];
};

type TestFnWithMetadata = {
  __withMetadata?: (metadata: TestMetadata, register: () => void) => void;
};

function registerTestWithMetadata(runtime: ExecutorRuntime, metadata: TestMetadata, register: () => void): void {
  const target = runtime.test as unknown as TestFnWithMetadata;
  if (typeof target.__withMetadata === "function") {
    target.__withMetadata(metadata, register);
    return;
  }
  register();
}

function testMetadataOf<World>(execution: ScenarioExecution<World>): TestMetadata {
  return {
    kind: execution.type,
    pickleId: execution.gherkin.id,
    ...(isScenarioOutlineExample(execution) ? { outlineId: execution.outline.outline.id } : {}),
    tags: [...execution.tags],
  };
}

type ScenarioOutlineExampleGroup<World> = {
  readonly group: ScenarioOutlineExample<World>["exampleGroup"];
  readonly examples: ScenarioOutlineExample<World>[];
};

type OutlineExampleCollection<World> = {
  readonly outline: ScenarioOutlineNode<World>;
  readonly order: string[];
  readonly groups: Map<string, ScenarioOutlineExampleGroup<World>>;
};

function runSuiteWithMetadata(
  suite: SuiteFn,
  metadata: SuiteMetadata,
  title: string,
  handler: () => void,
  timeout?: number
): void {
  const target = suite as SuiteFnWithMetadata;
  if (typeof target.__withMetadata === "function") {
    target.__withMetadata(metadata, () => {
      suite(title, handler, timeout);
    });
    return;
  }
  suite(title, handler, timeout);
}

function isScenarioOutlineExample<World>(
  execution: ScenarioExecution<World>
): execution is ScenarioOutlineExample<World> {
  return execution.type === "example";
}

function shouldDisplayExamplesGroup(group: ScenarioOutlineExample<unknown>["exampleGroup"], totalGroups: number): boolean {
  if (totalGroups > 1) {
    return true;
  }

  const name = group.name?.trim();
  return Boolean(name && name.length > 0);
}

function formatExamplesGroupTitle(
  group: ScenarioOutlineExample<unknown>["exampleGroup"],
  index: number
): string {
  const trimmed = group.name?.trim();
  if (trimmed && trimmed.length > 0) {
    return trimmed;
  }
  return `Table #${index + 1}`;
}

type GroupedExecutions<World> = {
  readonly standalone: ScenarioExecution<World>[];
  readonly collections: OutlineExampleCollection<World>[];
};

/**
 * Split executions into standalone scenarios and outline examples grouped by outline and
 * Examples table, in the order they are registered with the host runner.
 */
function groupExecutions<World>(
  executions: readonly ScenarioExecution<World>[]
): GroupedExecutions<World> {
  const standalone: ScenarioExecution<World>[] = [];
  const outlineExamples = new Map<string, OutlineExampleCollection<World>>();

  for (const execution of executions) {
    if (isScenarioOutlineExample(execution)) {
      const outlineId = execution.outline.scope.id;
      let collection = outlineExamples.get(outlineId);
      if (!collection) {
        collection = {
          outline: execution.outline,
          order: [],
          groups: new Map(),
        } satisfies OutlineExampleCollection<World>;
        outlineExamples.set(outlineId, collection);
      }

      const groupId = execution.exampleGroup.id;
      let groupInfo = collection.groups.get(groupId);
      if (!groupInfo) {
        groupInfo = {
          group: execution.exampleGroup,
          examples: [],
        } satisfies ScenarioOutlineExampleGroup<World>;
        collection.groups.set(groupId, groupInfo);
        collection.order.push(groupId);
      }

      groupInfo.examples.push(execution);
      continue;
    }

    standalone.push(execution);
  }

  return { standalone, collections: [...outlineExamples.values()] };
}

function orderedGroups<World>(
  collection: OutlineExampleCollection<World>
): ScenarioOutlineExampleGroup<World>[] {
  return collection.order
    .map((id) => collection.groups.get(id))
    .filter((info): info is ScenarioOutlineExampleGroup<World> => Boolean(info));
}

function resolveRuleMode<World>(
  rule: RuleNode<World>,
  feature: TestPlan<World>["feature"]["feature"]
): ExecutionMode {
  return resolveModeFromTags(
    rule.scope.mode,
    [...(rule.rule.tags ?? []), ...(rule.scope.tags ?? [])],
    { uri: feature.uri, feature: feature.name, rule: rule.rule.name }
  );
}

function resolveOutlineMode<World>(
  outline: ScenarioOutlineNode<World>,
  feature: TestPlan<World>["feature"]["feature"]
): ExecutionMode {
  return resolveModeFromTags(outline.mode, outline.tags, {
    uri: feature.uri,
    feature: feature.name,
    scenario: outline.name,
  });
}

/**
 * A scenario with no steps of its own checks nothing: the executor skips it before it starts, so none of its
 * hooks run (D-117). The Background is not added to it, so no steps at all means none of its own.
 */
function hasNoSteps<World>(execution: ScenarioExecution<World>): boolean {
  return execution.gherkinSteps.length === 0;
}

/** A Scenario Outline with no example rows holds nothing for the host to run, so it is not declared. */
function outlineHasExamples<World>(outline: ScenarioOutlineNode<World>): boolean {
  return outline.examples.length > 0;
}

/** A Rule that holds no scenario, and no outline with example rows, holds nothing for the host to run. */
function ruleHasExecutions<World>(rule: RuleNode<World>): boolean {
  return rule.scenarios.length > 0 || rule.scenarioOutlines.some(outlineHasExamples);
}

function classifyExecution<World>(
  execution: ScenarioExecution<World>,
  tagGate: TagGate,
  inSkippedSuite: boolean,
  inFocusedSuite: boolean,
  feature: TestPlan<World>["feature"]["feature"]
): {
  readonly state: SlotState;
  readonly reason?: ScenarioSkipReason;
  /** True when the scenario, or a suite around it, is focused (`.only`). */
  readonly focused: boolean;
} {
  // Same order as `scheduleScenario`: the selection, the skip tag, then no steps, then pending, then the mode.
  const gated = tagGate(execution.tags);
  if (gated !== undefined) {
    return { state: "skipped", reason: gated, focused: false };
  }
  if (hasNoSteps(execution)) {
    // Never focused: `.only` on a scenario that checks nothing focuses nothing.
    return { state: "skipped", reason: "no-steps", focused: false };
  }
  if (execution.pending) {
    return { state: "pending", focused: false };
  }
  const mode = resolveModeFromTags(execution.mode, execution.tags, {
    uri: feature.uri,
    feature: feature.name,
    scenario: execution.name,
  });
  if (inSkippedSuite || mode === "skip") {
    return { state: "skipped", reason: "skip-mode", focused: false };
  }
  return { state: "run", focused: inFocusedSuite || mode === "only" };
}

/**
 * Decide, before anything is registered with the host runner, which scenarios of the feature
 * run and which do not, in registration order. A skipped suite is walked here as well:
 * not every host runs the body of a skipped suite (the standalone runtime does not).
 */
function buildSkipPlan<World>(
  node: FeatureNode<World>,
  featureRef: ReturnType<typeof createFeatureRef>,
  tagGate: TagGate,
  featureMode: ExecutionMode,
  suiteFocusCounts: boolean
): SkipPlan<World> {
  const plan = new SkipPlan<World>(node.feature, featureRef);
  const classified: Array<{
    readonly execution: ScenarioExecution<World>;
    readonly containers: readonly string[];
    readonly state: SlotState;
    readonly reason?: ScenarioSkipReason;
    readonly focused: boolean;
  }> = [];

  const visit = (
    executions: readonly ScenarioExecution<World>[],
    containers: readonly string[],
    inSkippedSuite: boolean,
    inFocusedSuite: boolean
  ) => {
    const { standalone, collections } = groupExecutions(executions);
    const ordered = [
      ...standalone,
      ...collections.flatMap((collection) =>
        orderedGroups(collection).flatMap((group) => group.examples)
      ),
    ];
    for (const execution of ordered) {
      classified.push({
        execution,
        containers,
        ...classifyExecution(execution, tagGate, inSkippedSuite, inFocusedSuite, node.feature),
      });
    }
  };

  // A focused suite (`.only`) that is not itself inside a skipped suite.
  let focusedSuite = false;
  const noteSuite = (mode: ExecutionMode, inSkippedSuite: boolean) => {
    if (mode === "only" && !inSkippedSuite) {
      focusedSuite = true;
    }
  };

  const featureSkipped = featureMode === "skip";
  const featureFocused = featureMode === "only";
  noteSuite(featureMode, false);
  visit(node.scenarios, [], featureSkipped, featureFocused);
  for (const outline of node.scenarioOutlines.filter(outlineHasExamples)) {
    const mode = resolveOutlineMode(outline, node.feature);
    noteSuite(mode, featureSkipped);
    visit(
      outline.examples,
      [outline.scope.id],
      featureSkipped || mode === "skip",
      featureFocused || mode === "only"
    );
  }
  for (const rule of node.rules.filter(ruleHasExecutions)) {
    const ruleMode = resolveRuleMode(rule, node.feature);
    const ruleSkipped = featureSkipped || ruleMode === "skip";
    const ruleFocused = featureFocused || ruleMode === "only";
    noteSuite(ruleMode, featureSkipped);
    visit(rule.scenarios, [rule.scope.id], ruleSkipped, ruleFocused);
    for (const outline of rule.scenarioOutlines.filter(outlineHasExamples)) {
      const mode = resolveOutlineMode(outline, node.feature);
      noteSuite(mode, ruleSkipped);
      visit(
        outline.examples,
        [outline.scope.id, rule.scope.id],
        ruleSkipped || mode === "skip",
        ruleFocused || mode === "only"
      );
    }
  }

  // The host runs only the focused scenarios once anything in the file is focused. A scenario
  // it will not run cannot report its skipped neighbours, so it is not a candidate reporter.
  // Most hosts focus on the suite itself: a `.only` suite whose scenarios are all excluded still
  // makes the host skip everything outside it (Vitest, Playwright, the standalone runtime). Jest
  // does not: it focuses only when a test is itself focused (`suiteFocusCounts` is false there).
  const anyFocused =
    classified.some((entry) => entry.state === "run" && entry.focused) ||
    (suiteFocusCounts && focusedSuite);
  if (anyFocused) {
    plan.markFocused();
  }
  for (const { focused, ...slot } of classified) {
    plan.add({
      ...slot,
      state: slot.state === "run" && anyFocused && !focused ? "unfocused" : slot.state,
    });
  }

  plan.finalize();
  return plan;
}

/** What a host gives the end-of-run work: closing a pool of connections can take a while. */
const HOST_END_TIMEOUT_MS = 60_000;

export function registerFeaturePlan<World>(options: ExecuteFeatureOptions<World>): void {
  const { plan, runtime, adapter, config } = options;
  const dryRun = options.dryRun ?? isDryRunEnabled();
  if (!dryRun) {
    // AM1022: retries and repeat runs need `test.timeout`, and a count from the environment must be a number. Stops here, before
    // anything registers, with the same error whichever host loaded the feature.
    assertRetriesHaveTimeout(config, resolveRetries(config));
    assertRepeatHasTimeout(config, resolveRepeat(config));
  }
  if (!dryRun) {
    // The standalone runtime prints the terminal itself, so a step's console output is its log entries (D-134).
    captureConsoleFor(runtime, config);
  }
  const quarantine = createQuarantineLookup(options.quarantine, { dryRun, strict: isStrictEnabled() });
  const feature = plan.feature;
  // The selection and `test.exclude` together (an exclusion holds whichever of `--tags`, the variables or the config
  // selects), then `test.skipTag`.
  const tagGate = createTagGate(config.test);
  const eventEmitter = getEventEmitter();
  const featureRef = createFeatureRef(feature.feature);
  const hostSteps = hostStepsOf(runtime);
  const lifecycle = new ScopeLifecycle(adapter, {
    dryRun,
    hostSteps,
    scopeTags: collectScopeTags(feature),
  });

  const featureTags = [
    ...(feature.feature.tags ?? []),
    ...(feature.scope.tags ?? []),
  ];
  const featureMode = resolveModeFromTags(feature.scope.mode, featureTags, {
    uri: feature.feature.uri,
    feature: feature.feature.name,
  });
  const featureTimeout = resolveTimeout(feature.scope.timeout, config);
  const featureSuite = selectSuiteByMode(runtime.suite, featureMode);
  const skips = buildSkipPlan(
    feature,
    featureRef,
    tagGate,
    featureMode,
    !runtime.focusRequiresRunnableTest
  );

  runSuiteWithMetadata(
    featureSuite,
    { kind: "feature", keyword: feature.keyword, ...(feature.feature.uri ? { uri: feature.feature.uri } : {}) },
    feature.name,
    () => {
      if (!dryRun) {
        runtime.beforeAll(async () => {
          await eventEmitter.featureStarted({ feature: featureRef });
        });
        runtime.afterAll(async () => {
          await eventEmitter.featureCompleted({ feature: featureRef });
        });
      }
      lifecycle.configurePersistentScope(feature.scope, runtime);
      registerScenarios(feature.scenarios, runtime, config, tagGate, lifecycle, feature.feature, skips, quarantine);
      registerScenarioOutlines(feature.scenarioOutlines, runtime, config, tagGate, lifecycle, feature.feature, featureRef, skips, quarantine);
      registerRules(feature.rules, runtime, config, tagGate, lifecycle, feature.feature, featureRef, skips, quarantine);
    },
    featureTimeout.milliseconds
  );

  // Work that outlives a feature (see `onHostEnd`) waits for the end of the host's worker (D-111): the worker's own
  // teardown where the runtime has one (Playwright), a root-level afterAll of the test file where it has not (Vitest, Jest).
  if (!dryRun && hasHostEnd()) {
    if (runtime.afterWorker) {
      runtime.afterWorker(runHostEnd, HOST_END_TIMEOUT_MS);
    } else {
      runtime.afterAll(runHostEnd, HOST_END_TIMEOUT_MS);
    }
  }

  // When no scenario runs, the host runner never runs the feature's beforeAll and afterAll, so
  // nothing registered above can report the feature or its skipped scenarios. Do it here.
  const reportsHere = runtime.reportsSkippedFeatures?.() ?? true;
  if (!dryRun && skips.skippedCount > 0 && reportsHere) {
    if (runtime.onCollected) {
      // A runtime that registers every feature before it runs any calls back once all are
      // registered, one feature at a time in registration order, and waits for each. Reporting
      // from there gives the events of these features a defined order. It also tells whether
      // something in another feature is focused: the runtime then skips this feature's scenarios
      // too, so none of them can report their skipped neighbours, and the feature is reported
      // as one where nothing runs.
      const source = {
        feature: featureRef.name,
        ...(featureRef.uri ? { uri: featureRef.uri } : {}),
      };
      if (!skips.hasRunnable) {
        runtime.onCollected(() => skips.reportWholeFeature(), source);
      } else if (!skips.hasFocusedScenario) {
        runtime.onCollected(async ({ focused }) => {
          if (focused) {
            await skips.reportWholeFeature();
          }
        }, source);
      }
    } else if (!skips.hasRunnable) {
      skips.emitWholeFeature();
    }
  }
}

export function collectScopeTags<World>(
  feature: TestPlan<World>["feature"]
): ReadonlyMap<string, readonly string[]> {
  const entries = new Map<string, readonly string[]>();
  const merge = (...sources: ReadonlyArray<readonly string[] | undefined>) => [
    ...new Set(sources.flatMap((source) => source ?? [])),
  ];

  entries.set(feature.scope.id, merge(feature.feature.tags, feature.scope.tags));

  for (const outline of feature.scenarioOutlines) {
    entries.set(outline.scope.id, merge(outline.tags, outline.scope.tags));
  }

  for (const rule of feature.rules) {
    entries.set(rule.scope.id, merge(rule.rule.tags, rule.scope.tags));
    for (const outline of rule.scenarioOutlines) {
      entries.set(outline.scope.id, merge(outline.tags, outline.scope.tags));
    }
  }

  return entries;
}

function registerRules<World>(
  rules: readonly RuleNode<World>[],
  runtime: ExecutorRuntime,
  config: ExecutorConfig,
  tagGate: TagGate,
  lifecycle: ScopeLifecycle<World>,
  feature: TestPlan<World>["feature"]["feature"],
  featureRef: ReturnType<typeof createFeatureRef>,
  skips: SkipPlan<World>,
  quarantine: QuarantineLookup
): void {
  const eventEmitter = getEventEmitter();
  for (const rule of rules.filter(ruleHasExecutions)) {
    const ruleRef = createRuleRef(rule.rule);
    const ruleMode = resolveRuleMode(rule, feature);
    const suite = selectSuiteByMode(runtime.suite, ruleMode);
    const timeout = resolveTimeout(rule.scope.timeout, config);
      runSuiteWithMetadata(
        suite,
        { kind: "rule", keyword: rule.keyword },
        rule.name,
        () => {
          if (!lifecycle.dryRun) {
            runtime.beforeAll(async () => {
              await eventEmitter.ruleStarted({ feature: featureRef, rule: ruleRef });
            });
            runtime.afterAll(async () => {
              await eventEmitter.ruleCompleted({ feature: featureRef, rule: ruleRef });
            });
          }
          lifecycle.configurePersistentScope(rule.scope, runtime);
          registerScenarios(rule.scenarios, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
          registerScenarioOutlines(rule.scenarioOutlines, runtime, config, tagGate, lifecycle, feature, featureRef, skips, quarantine);
        },
        timeout.milliseconds
      );
  }
}

function registerScenarioOutlines<World>(
  outlines: readonly ScenarioOutlineNode<World>[],
  runtime: ExecutorRuntime,
  config: ExecutorConfig,
  tagGate: TagGate,
  lifecycle: ScopeLifecycle<World>,
  feature: TestPlan<World>["feature"]["feature"],
  featureRef: ReturnType<typeof createFeatureRef>,
  skips: SkipPlan<World>,
  quarantine: QuarantineLookup
): void {
  const eventEmitter = getEventEmitter();
  for (const outline of outlines.filter(outlineHasExamples)) {
    const outlineMode = resolveOutlineMode(outline, feature);
    const suite = selectSuiteByMode(runtime.suite, outlineMode);
    const timeout = resolveTimeout(outline.timeout, config);
    runSuiteWithMetadata(
      suite,
      { kind: "scenarioOutline", keyword: outline.keyword },
      outline.name,
      () => {
        const firstRule = outline.examples[0]?.rule?.rule;
        if (!lifecycle.dryRun) {
          runtime.beforeAll(async () => {
            await eventEmitter.scenarioOutlineStarted({
              feature: featureRef,
              scenarioOutline: outline.outline,
              ...(firstRule ? { rule: createRuleRef(firstRule) } : {}),
            });
          });
          runtime.afterAll(async () => {
            await eventEmitter.scenarioOutlineCompleted({
              feature: featureRef,
              scenarioOutline: outline.outline,
              ...(firstRule ? { rule: createRuleRef(firstRule) } : {}),
            });
          });
        }
        lifecycle.configurePersistentScope(outline.scope, runtime);
        registerScenarioExecutions(outline.examples, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
      },
      timeout.milliseconds
    );
  }
}

function registerScenarios<World>(
  scenarios: readonly ScenarioNode<World>[],
  runtime: ExecutorRuntime,
  config: ExecutorConfig,
  tagGate: TagGate,
  lifecycle: ScopeLifecycle<World>,
  feature: TestPlan<World>["feature"]["feature"],
  skips: SkipPlan<World>,
  quarantine: QuarantineLookup
): void {
  registerScenarioExecutions(scenarios, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
}

function registerScenarioExecutions<World>(
  executions: readonly ScenarioExecution<World>[],
  runtime: ExecutorRuntime,
  config: ExecutorConfig,
  tagGate: TagGate,
  lifecycle: ScopeLifecycle<World>,
  feature: TestPlan<World>["feature"]["feature"],
  skips: SkipPlan<World>,
  quarantine: QuarantineLookup
): void {
  const { standalone, collections } = groupExecutions(executions);

  for (const execution of standalone) {
    scheduleScenario(execution, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
  }

  for (const collection of collections) {
    const groups = orderedGroups(collection);

    if (groups.length === 0) {
      continue;
    }

    if (groups.length === 1) {
      const [singleGroup] = groups;
      if (singleGroup && !shouldDisplayExamplesGroup(singleGroup.group, groups.length)) {
        for (const example of singleGroup.examples) {
          scheduleScenario(example, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
        }
        continue;
      }
    }

    groups.forEach((info, index) => {
      const title = formatExamplesGroupTitle(info.group, index);
      const keyword = (info.group.keyword ?? "Examples").trim() || "Examples";
      runSuiteWithMetadata(
        runtime.suite,
        { kind: "examples", keyword },
        title,
        () => {
          for (const example of info.examples) {
            scheduleScenario(example, runtime, config, tagGate, lifecycle, feature, skips, quarantine);
          }
        }
      );
    });
  }
}

function scheduleScenario<World>(
  execution: ScenarioExecution<World>,
  runtime: ExecutorRuntime,
  config: ExecutorConfig,
  tagGate: TagGate,
  lifecycle: ScopeLifecycle<World>,
  feature: TestPlan<World>["feature"]["feature"],
  skips: SkipPlan<World>,
  quarantine: QuarantineLookup
): void {
  const title = buildScenarioTitle(execution);

  // Same order as `classifyExecution`: the selection, the skip tag, then no steps, then pending, then the mode.
  const gated = tagGate(execution.tags);
  if (gated !== undefined) {
    registerSkippedScenarioTest(runtime, title, gated);
    return;
  }

  if (hasNoSteps(execution)) {
    registerSkippedScenarioTest(runtime, title, "no-steps");
    return;
  }

  if (execution.pending) {
    execution.markPending(execution.pendingReason);
    registerPendingScenarioTest(execution, runtime, title);
    return;
  }

  const effectiveMode = resolveModeFromTags(execution.mode, execution.tags, {
    uri: feature.uri,
    feature: feature.name,
    scenario: execution.name,
  });
  const testFn = selectTestByMode(runtime.test, effectiveMode);
  const scenarioTimeout = resolveTimeout(execution.timeout, config);
  const { retries } = lifecycle.dryRun ? NO_RETRIES : resolveRetries(config);
  const { repeat } = lifecycle.dryRun ? NO_REPEAT : resolveRepeat(config);
  // A quarantine entry that holds this scenario is resolved here, before the bounds: a held scenario must conclude inside the
  // executor, so a step that hangs past the scenario's timeout ends the attempt as a failure the entry holds, and not the
  // host's test as a timeout no entry can hold.
  const hold = quarantine.holdFor(execution);
  // With retries, repetitions or a quarantine entry each attempt is bounded by the scenario's timeout (`attemptTimeoutMs`).
  // The host's test gets that timeout once for every attempt it may make (`mostAttempts`), and once more for every wait for
  // an abandoned attempt to clean up (one after each attempt but the last, each bounded by the same timeout, and one for the
  // last when an entry holds the scenario, whose hold is reached only after it). Without any the host's timeout is the
  // scenario's, as it always was.
  const bounded = retries > 0 || repeat > 1 || hold !== undefined;
  const mostAttempts = repeat * (retries + 1);
  const cleanups = mostAttempts - 1 + (hold !== undefined ? 1 : 0);
  const hostTimeout =
    bounded && scenarioTimeout.milliseconds !== undefined
      ? scenarioTimeout.milliseconds * (mostAttempts + cleanups)
      : scenarioTimeout.milliseconds;
  const attemptTimeoutMs = bounded ? scenarioTimeout.milliseconds : undefined;

  // The test is registered with what a runtime may ask of it before it runs (see `TestMetadata`).
  const register = (body: () => Promise<void>): void =>
    registerTestWithMetadata(runtime, testMetadataOf(execution), () => testFn(title, body, hostTimeout));
  register(async () => {
    if (lifecycle.dryRun) {
      runScenarioDryRun(execution);
      return;
    }

    // Skipped scenarios that precede this one are reported by it (see `SkipPlan`).
    await skips.emitBefore(execution);

    const hooks = lifecycle.collectScenarioHooks(execution);
    const pickle = requirePickle(feature, execution.gherkin.id);

    // One repetition after another, and in each one attempt after another with a world of its own, until one does not
    // fail or the retries are used up (D-131 item 4: the retry loop with one more level). Every repetition runs, even
    // after one fails, because the count is the point. The host's test fails with the first failing repetition's error.
    const results: RepetitionResult[] = [];
    let concluded: ScenarioOutcome | undefined;
    let firstFailure: { readonly error: unknown } | undefined;
    let followingError: { readonly error: unknown } | undefined;
    let listenerError: { readonly error: unknown } | undefined;
    let lastResult: ScenarioExecution<unknown>["result"] | undefined;
    const hostSteps = hostStepsOf(runtime);
    // One repetition: its attempts, each with a world of its own, until one does not fail or the retries are used up.
    const runRepetition = async (index: number): Promise<void> => {
      for (let attempt = 0; ; attempt += 1) {
        const attemptOptions: AttemptOptions<World> = {
          execution,
          runtime,
          config,
          lifecycle,
          skips,
          hooks,
          pickle,
          title,
          attempt,
          retries,
          attemptTimeoutMs,
          ...(repeat > 1 ? { repeat: { index, of: repeat } } : {}),
          previous: [...results],
          ...(hold ? { quarantine: { hold, strict: quarantine.strict } } : {}),
        };
        // The first attempt's steps are children of the host's test, or of its repetition; each retry is a parent step of its
        // own (D-135 item 5).
        const ended =
          attempt === 0
            ? await runAttempt(attemptOptions)
            : await hostSteps.run({ kind: "attempt", title: `Retry ${attempt}` }, () => runAttempt(attemptOptions));
        // An attempt that timed out is still running: let it finish and clean up before the next one starts, but only
        // for one more timeout, so a step that never settles cannot hold the next one back for ever.
        if (ended.willBeRetried) {
          await waitForAttemptCleanup(ended.settled, attemptTimeoutMs, { scenario: `"${title}"`, attempt });
          continue;
        }
        results.push({ status: ended.status, attempts: attempt + 1 });
        lastResult = ended.result;
        concluded = ended.outcome ?? concluded;
        firstFailure ??= ended.thrown;
        followingError ??= ended.followingError;
        listenerError ??= ended.listenerError;
        if (!ended.endsScenario) {
          await waitForAttemptCleanup(ended.settled, attemptTimeoutMs, { scenario: `"${title}"`, attempt });
        }
        return;
      }
    };
    for (let index = 0; index < repeat; index += 1) {
      // The first repetition's steps are children of the host's test; each repetition after it is a parent step of its own.
      if (index === 0) {
        await runRepetition(index);
      } else {
        await hostSteps.run({ kind: "attempt", title: `Repetition ${index + 1} of ${repeat}` }, () => runRepetition(index));
      }
      if (endsRepeating(results[results.length - 1]?.status ?? "passed")) {
        break;
      }
    }
    // What the quarantine entry made of the scenario: a held one does not fail the host's test (the failure's detail is in the
    // events), and says so where the host can.
    const held = hold !== undefined && concluded?.quarantine?.state === "held";
    if (firstFailure && !held) {
      throw firstFailure.error;
    }
    if (listenerError) {
      throw listenerError.error;
    }
    if (followingError) {
      throw followingError.error;
    }
    if (hold !== undefined && concluded !== undefined) {
      reportQuarantine(runtime, title, hold, concluded);
    }

    // A pending scenario returned normally above, which a host reports as passed. Say it was skipped, where the host can.
    if (lastResult?.status === "pending") {
      runtime.skipCurrentTest?.(lastResult.reason ?? execution.pendingReason);
    }
  });
}

/**
 * Tells the host what a quarantine entry made of the scenario, through what the host has (D-125 item 7): a held scenario is
 * shown skipped, with the reason, where a running test can be skipped (Vitest, Playwright), and passed with a warning line
 * where it cannot (Jest). One that passed with nothing to hold gets the AM7005 warning. The standalone runtime counts and
 * prints a held scenario itself, from the outcome it is told (`reportOutcome`), and ignores the skip.
 */
function reportQuarantine(runtime: ExecutorRuntime, title: string, hold: QuarantineHold, outcome: ScenarioOutcome): void {
  const { quarantine } = outcome;
  if (quarantine?.state === "held") {
    if (outcome.status !== "passed" && runtime.skipCurrentTest) {
      runtime.skipCurrentTest(heldSkipReason(hold));
      return;
    }
    runtime.warn?.(heldLine(title, outcome.status, hold));
    return;
  }
  if (quarantine?.state === "passed" && outcome.status === "passed") {
    runtime.warn?.(unneededLine(title, hold));
  }
}

/** No retries: what a dry run, and a config that sets none, gets. */
const NO_RETRIES = { retries: 0, source: "test.retries" } as const;

/** One run of each scenario: what a dry run, and a config that sets no repeat, gets. */
const NO_REPEAT = { repeat: 1, source: "test.repeat" } as const;

interface AttemptOptions<World> {
  readonly execution: ScenarioExecution<World>;
  readonly runtime: ExecutorRuntime;
  readonly config: ExecutorConfig;
  readonly lifecycle: ScopeLifecycle<World>;
  readonly skips: SkipPlan<World>;
  readonly hooks: ReturnType<ScopeLifecycle<World>["collectScenarioHooks"]>;
  readonly pickle: ReturnType<typeof requirePickle>;
  readonly title: string;
  /** Zero-based. */
  readonly attempt: number;
  /** How many more attempts a failed one may be followed by, in all. */
  readonly retries: number;
  /** The scenario's timeout, enforced on each attempt. Set only when the scenario is retried or repeated. */
  readonly attemptTimeoutMs: number | undefined;
  /** Which repetition this is. Absent when the scenario is run once. */
  readonly repeat?: { readonly index: number; readonly of: number };
  /** How the repetitions before this one ended. */
  readonly previous: readonly RepetitionResult[];
  /** The quarantine entry that holds this scenario, and whether the run is strict. Absent: the scenario is not quarantined. */
  readonly quarantine?: { readonly hold: QuarantineHold; readonly strict: boolean };
}

interface AttemptEnd {
  /** What the attempt threw, when it failed. */
  readonly thrown?: { readonly error: unknown };
  /** A listener that failed while the skipped scenarios that follow were reported. Kept until the scenario ends. */
  readonly followingError?: { readonly error: unknown };
  /**
   * A strict listener rejected (see `isStrictListenerFailure`). That is the harness failing, not the scenario, so a quarantine entry
   * that holds the scenario does not hold it: the host's test fails with it.
   */
  readonly listenerError?: { readonly error: unknown };
  /** The attempt failed and another follows it. */
  readonly willBeRetried: boolean;
  /** How the attempt ended. */
  readonly status: ScenarioEventStatus;
  /** This was the scenario's last attempt: no retry and no repetition follows it. */
  readonly endsScenario: boolean;
  /** What the run concludes about the scenario, on its last attempt only (the one that says `endsScenario`). */
  readonly outcome?: ScenarioOutcome;
  /**
   * The attempt's own result. The execution's is shared by every run of the scenario that is open in the process (a load's
   * virtual users), so what follows the attempt reads this one.
   */
  readonly result: ScenarioExecution<unknown>["result"];
  /** Settles when the attempt's own run is over: its steps, After hooks and world disposal. Never rejects. */
  readonly settled: Promise<void>;
}

/**
 * One attempt at a scenario: its events (started, status, completed), its hooks and steps with a world of its own, and
 * the outcome the run concludes when this is the last. An attempt does not throw: how it ended is returned, so the
 * caller can decide to run another before the host's test fails.
 */
async function runAttempt<World>(options: AttemptOptions<World>): Promise<AttemptEnd> {
  const { runtime, config, lifecycle, skips, hooks, pickle, title, attempt, retries, attemptTimeoutMs, repeat, previous, quarantine } = options;
  // Which attempt, of which repetition. Only a scenario that is retried or repeated says so: an absent `attempt` reads as 0.
  const position = {
    ...(retries > 0 || repeat !== undefined ? { attempt } : {}),
    ...(repeat !== undefined ? { repeat } : {}),
  };
  const eventEmitter = getEventEmitter();
  const scenarioScope = pickle.scenario;

  // The result of an earlier attempt must not stand for this one when a hook fails before any step runs.
  options.execution.reset();
  // This attempt's view of the execution: an attempt that timed out keeps running, and it must not write to the next one.
  const execution = createAttemptExecution(options.execution);
  const isExample = isScenarioOutlineExample(execution);

  if (isExample) {
    await eventEmitter.exampleStarted({
      feature: pickle.feature,
      scenarioOutline: execution.outline.outline,
      example: execution.exampleGroup,
      pickle,
      ...(pickle.rule ? { rule: pickle.rule } : {}),
    });
  }

  await eventEmitter.scenarioStarted({
    feature: pickle.feature,
    scenario: scenarioScope,
    pickle,
    ...(pickle.rule ? { rule: pickle.rule } : {}),
    ...(Object.keys(position).length > 0 ? { metadata: position } : {}),
  });

  let status: TestStatusValue | undefined;
  let scenarioError: unknown;
  let thrown: { readonly error: unknown } | undefined;
  let followingError: { readonly error: unknown } | undefined;
  let willBeRetried = false;
  // The error event's listener rejected: that failure is the harness's, so the scenario is not run again for it.
  let notificationFailed = false;
  const scenarioStartedAt = performance.now();
  // The attempt's own run, which an attempt that times out leaves running.
  let running: Promise<void> = Promise.resolve();
  try {
    const run = (): Promise<void> => {
      running = lifecycle.runScenario(
        execution,
        hooks,
        async (_world, context) => {
          await runScenarioExecution(execution, context);
        },
        {
          events: { pickle },
          // `logging.groupSteps` wraps a step's console output in a group; a captured console has no output to wrap: the
          // step's entries are shown under it.
          ...(config.logging?.groupSteps && !isConsoleCaptured() ? { groupStepLogging: true } : {}),
        }
      );
      return running;
    };
    await withTimeout("scenario", `"${title}"`, attemptTimeoutMs, run);
    status = testStatusOf(execution.result.status);
  } catch (error) {
    status = TestStatus.FAILED;
    scenarioError = error;
    thrown = { error };
    settleThrownResult(execution, error);
    // A step or hook of this attempt that is still running (it timed out) can no longer change the result or report, and
    // a step it is in ends now, so its finalizers (stopping a poll) run at the timeout and not when it settles.
    endAttempt(execution, error);
    if (!isGherkinStepError(error)) {
      // A strict listener of the error event may reject. The scenario's completion is reported all the same, as it was
      // when that sat in a `finally`, and the rejection is what the test fails with.
      try {
        await eventEmitter.errorRaised({
          error,
          phase: "scenario",
          feature: pickle.feature,
          scenario: pickle.scenario,
          ...(pickle.rule ? { rule: pickle.rule } : {}),
          pickle,
        });
      } catch (rejection) {
        thrown = { error: rejection };
        notificationFailed = true;
      }
    }
  }

  endAttempt(execution);

  // Only a failure is retried, and not one that is a diagnostic: an undefined step or a missing fixture fails the same
  // way every time. Not a skipped or pending scenario, or one that ended with no verdict.
  const failed = execution.result.status === "failed";
  // A strict listener's failure is the harness's whichever event it came from (a step, a hook, the scenario's own, or the error
  // event's): the dispatcher marks it where it rethrows it, and a step's error may wrap it. It is not run again, and no
  // quarantine entry holds it.
  const listenerFailed = notificationFailed || (thrown !== undefined && isStrictListenerFailure(thrown.error));
  willBeRetried = failed && !listenerFailed && attempt < retries && !isDiagnosticFailure(scenarioError ?? execution.result.error);

  // This was the scenario's last attempt when no retry follows it and no repetition does: the last repetition, or one
  // that ended `skipped` or `pending`, which the rest could not change (D-131 item 7).
  const endsScenario =
    !willBeRetried && (repeat === undefined || repeat.index === repeat.of - 1 || endsRepeating(execution.result.status));
  // What the run concludes about the scenario, on its last attempt only: the status is that attempt's, and an attempt
  // that passed after an earlier one failed is flaky. A repeated scenario's is the verdict over its repetitions. Only the
  // completed events carry it.
  const concluded: ScenarioOutcome | undefined = !endsScenario
    ? undefined
    : repeat === undefined
      ? {
          status: execution.result.status,
          attempts: attempt + 1,
          ...(execution.result.status === "passed" && attempt > 0 ? { flaky: true as const } : {}),
        }
      : outcomeOfRepetitions([...previous, { status: execution.result.status, attempts: attempt + 1 }], repeat.of);

  // A scenario a quarantine entry names runs as any other, and the entry then decides what its outcome means for the run
  // (D-129): held, or no longer needed. Under `--strict` an entry that holds nothing fails the scenario with AM7005, as
  // its own error: the attempt reports it failed, the host's test throws it.
  const verdict = concluded && quarantine ? applyQuarantine(concluded, quarantine.hold, title, quarantine.strict) : undefined;
  const outcome = verdict?.outcome ?? concluded;
  let settled = execution.result;
  if (verdict?.strictFailure) {
    const error = verdict.strictFailure;
    options.execution.markFailed(error);
    settled = { ...execution.result, status: "failed", error };
    status = TestStatus.FAILED;
    scenarioError = error;
    thrown = { error };
  }

  const statusMetadata = {
    result: settled,
    status: settled.status,
    durationMs: performance.now() - scenarioStartedAt,
    ...(scenarioError !== undefined || settled.error !== undefined ? { error: scenarioError ?? settled.error } : {}),
    ...position,
  };
  const completedMetadata = {
    ...statusMetadata,
    ...(retries > 0 ? { willBeRetried } : {}),
    ...(outcome ? { outcome } : {}),
  };
  if (outcome) {
    runtime.reportOutcome?.(outcome);
  }
  if (status) {
    await eventEmitter.statusChanged({
      status,
      feature: pickle.feature,
      scenario: pickle.scenario,
      ...(pickle.rule ? { rule: pickle.rule } : {}),
      pickle,
      metadata: statusMetadata,
    });
  }

  await eventEmitter.scenarioCompleted({
    feature: pickle.feature,
    scenario: scenarioScope,
    pickle,
    ...(pickle.rule ? { rule: pickle.rule } : {}),
    metadata: completedMetadata,
  });

  if (isExample) {
    await eventEmitter.exampleCompleted({
      feature: pickle.feature,
      scenarioOutline: execution.outline.outline,
      example: execution.exampleGroup,
      pickle,
      ...(pickle.rule ? { rule: pickle.rule } : {}),
      metadata: completedMetadata,
    });
  }

  // Skipped scenarios that follow this one are reported once, after its last attempt. A listener failure here must not
  // replace the scenario's own error, so it is held back and only thrown when the scenario did not throw.
  if (endsScenario) {
    followingError = await skips.emitAfter(options.execution).then(
      () => undefined,
      (error: unknown) => ({ error })
    );
  }

  return {
    ...(thrown ? { thrown } : {}),
    ...(followingError ? { followingError } : {}),
    ...(listenerFailed && thrown ? { listenerError: thrown } : {}),
    willBeRetried,
    status: settled.status,
    endsScenario,
    ...(outcome ? { outcome } : {}),
    result: settled,
    settled: running.then(
      () => undefined,
      () => undefined
    ),
  };
}

/**
 * What a repeated scenario's last event says about it: the verdict over its repetitions (`reduceRepetitions`), the
 * attempts all of them made, and the counts. It is flaky when it passed and any repetition needed a retry.
 */
function outcomeOfRepetitions(results: readonly RepetitionResult[], of: number): ScenarioOutcome {
  const status = reduceRepetitions(results);
  return {
    status,
    attempts: results.reduce((total, result) => total + result.attempts, 0),
    ...(status === "passed" && results.some((result) => result.attempts > 1) ? { flaky: true as const } : {}),
    repeat: countRepetitions(results, of),
  };
}

/** Whether a failure says Autometa is used wrongly (it has an `AM` code), so running the scenario again cannot change it. */
function isDiagnosticFailure(error: unknown): boolean {
  // A cause may be one error or, from the lifecycle's `combineErrors`, a list of them: walk both.
  const seen = new Set<unknown>();
  const pending: unknown[] = [error];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    if (Array.isArray(current)) {
      pending.push(...current);
      continue;
    }
    if (isDiagnosticError(current) || isDiagnosticError(thrownValueOf(current))) {
      return true;
    }
    if (current instanceof Error) {
      pending.push((current as { cause?: unknown }).cause);
    }
  }
  return false;
}

/** The status `status.changed` reports for how a scenario ended: every status that fails the run is `failed`. */
function testStatusOf(status: ScenarioEventStatus): TestStatusValue | undefined {
  switch (status) {
    case "passed":
      return TestStatus.PASSED;
    case "failed":
    case "inconclusive":
    case "judge-error":
    case "budget-exceeded":
      return TestStatus.FAILED;
    case "skipped":
    case "pending":
      return TestStatus.SKIPPED;
    default:
      return undefined;
  }
}

/**
 * A scenario whose test throws did not pass, whatever its steps left on the result: a Before hook that failed ran no step,
 * and an After hook that failed comes after the steps. Marks the result so the events and the outcome say so. A scenario a
 * step already ended (failed, or with no verdict) keeps what it was marked.
 */
function settleThrownResult<World>(execution: ScenarioExecution<World>, error: unknown): void {
  const { status } = execution.result;
  if (status === "failed" || status === "inconclusive" || status === "judge-error" || status === "budget-exceeded") {
    return;
  }
  const ended = endSignalOf(error);
  if (ended) {
    execution.markEnded(ended.status, ended.reason.length > 0 ? ended.reason : undefined, error);
  } else {
    execution.markFailed(error);
  }
}

function registerSkippedScenarioTest(runtime: ExecutorRuntime, title: string, reason: ScenarioSkipReason): void {
  if (typeof runtime.test.skipWithReason === "function") {
    runtime.test.skipWithReason(title, reason);
    return;
  }
  runtime.test.skip(title, () => undefined);
}

function registerPendingScenarioTest<World>(
  execution: ScenarioExecution<World>,
  runtime: ExecutorRuntime,
  title: string
): void {
  const reason = execution.pendingReason;
  const { test } = runtime;

  if (typeof test.todo === "function") {
    test.todo(title, reason);
    return;
  }

  if (typeof test.pending === "function") {
    test.pending(title, reason);
    return;
  }

  if (typeof test.skip === "function") {
    test.skip(title, () => undefined);
    return;
  }

  test(title, () => undefined);
}

function buildScenarioTitle<World>(execution: ScenarioExecution<World>): string {
  if (!isScenarioOutlineExample(execution)) {
    return execution.name;
  }
  const descriptor = formatExampleDescriptor(execution);
  if (!descriptor) {
    return `${execution.name} [Example ${execution.exampleIndex + 1}]`;
  }
  return `${execution.name} [${descriptor}]`;
}

function formatExampleDescriptor<World>(
  example: ScenarioOutlineExample<World>
): string | undefined {
  const segments: string[] = [];
  segments.push(`Example ${example.exampleIndex + 1}`);
  const groupName = example.exampleGroup.name?.trim();
  if (groupName) {
    segments.push(groupName);
  }
  const valueSummary = formatExampleValues(example.exampleGroup, example.exampleIndex);
  if (valueSummary) {
    segments.push(valueSummary);
  }
  return segments.length > 0 ? segments.join(" · ") : undefined;
}

function formatExampleValues(
  group: ScenarioOutlineExample<unknown>["exampleGroup"],
  index: number
): string | undefined {
  const headers = group.tableHeader ?? [];
  const rows = group.tableBody ?? [];
  const row = rows[index];
  if (!row || headers.length === 0) {
    return undefined;
  }
  const pairs: string[] = [];
  headers.forEach((header, headerIndex) => {
    const key = header?.trim();
    if (!key) {
      return;
    }
    const value = row[headerIndex] ?? "";
    pairs.push(`${key}=${String(value).trim()}`);
  });
  return pairs.length > 0 ? pairs.join(", ") : undefined;
}
