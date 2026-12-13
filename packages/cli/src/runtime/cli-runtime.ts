import "source-map-support/register.js";

import type {
  CollectionSource,
  ExecutorRuntime,
  HookHandler,
  HookLogListener,
  SuiteFn,
  TestFn,
} from "@autometa/executor";

import { isNoVerdictStatus, registerTestListener, type HookDescriptor, type ScenarioOutcome } from "@autometa/events";

import type { HookFailure, RuntimeSummary, ScenarioReport } from "./types";
import {
  HierarchicalReporter,
  type HierarchicalReporterOptions,
  type RuntimeReporter,
  type RunEndEvent,
  type RunStartEvent,
  type SuiteLifecycleEvent,
  type TestResultEvent,
} from "../utils/reporter";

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
  readonly reporters?: readonly RuntimeReporter[];
  readonly reporter?: {
    readonly hierarchical?: HierarchicalReporterOptions;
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
}

interface ExecutionContext {
  readonly skip: boolean;
  readonly focus: boolean;
  readonly path: readonly string[];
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
  readonly hookLogger: HookLogListener;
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
    success: true,
  };

  /** Read through a function: `skipCurrentTest` sets it while the handler runs, which control flow analysis cannot see. */
  const skipRequestedByCurrentTest = (): { readonly reason?: string } | undefined => skippedCurrentTest;
  /** Read through a function, for the same reason: `reportOutcome` sets it while the handler runs. */
  const outcomeReportedByCurrentTest = (): ScenarioOutcome | undefined => reportedOutcome;

  let emitHookLog: HookLogListener = () => undefined;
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
  }): void {
    const node: TestNode = {
      title: entry.title,
      mode: entry.mode,
      kind: entry.kind,
      ...(entry.handler ? { handler: entry.handler } : {}),
      ...(entry.timeout !== undefined ? { timeout: entry.timeout } : {}),
      ...(entry.reason !== undefined ? { reason: entry.reason } : {}),
      ...(entry.loadFailure ? { loadFailure: entry.loadFailure } : {}),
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

  const testSkip = ((title: string, _handler?: () => void, timeout?: number) => {
    registerTest({
      title,
      ...(timeout !== undefined ? { timeout } : {}),
      mode: "skip",
      kind: "test",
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
    registerTest({ title, mode: "skip", kind: "test", reason });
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

  const hookLogger: HookLogListener = (event) => {
    emitHookLog(event);
  };

  async function execute(): Promise<RuntimeSummary> {
    const startedAt = clock.now();
    const reports: ScenarioReport[] = [];
    const reporters: RuntimeReporter[] = [
      ...(options.reporters
        ? [...options.reporters]
        : [new HierarchicalReporter(undefined, options.reporter?.hierarchical)]),
    ];

    emitHookLog = (event) => {
      for (const reporter of reporters) {
        if (typeof reporter.onHookLog === "function") {
          reporter.onHookLog(event);
        }
      }
    };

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

    await dispatchRunStart({ timestamp: startedAt });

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
      });
    } finally {
      stopListening();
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
      durationMs: finishedAt - startedAt,
      success: state.success && hookFailures.length === 0,
      scenarios: reports,
      ...(hookFailures.length > 0 ? { hookFailures } : {}),
    };

    await dispatchRunEnd({ timestamp: finishedAt, summary });

    emitHookLog = () => undefined;

    return summary;

    async function runSuite(node: SuiteNode, context: ExecutionContext): Promise<void> {
      const skip = context.skip || node.mode === "skip";
      const focus = context.focus || node.mode === "only";
      // The synthetic root is not part of a path; every other suite is, a top-level one (a feature) included.
      const suitePath = node === root ? context.path : [...context.path, node.title];

      // Every suite but the synthetic root, whatever its title: a feature may have no name, and it is in the path.
      const shouldTrack = node !== root;
      if (shouldTrack) {
        await dispatchSuiteStart({
          title: node.title,
          ancestors: context.path,
          path: suitePath,
          ...(node.metadata?.kind ? { kind: node.metadata.kind } : {}),
          ...(node.metadata?.keyword ? { keyword: node.metadata.keyword } : {}),
        });
      }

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
        ...(setupFailure ? { setupFailure } : {}),
      };

      for (const child of node.children) {
        if (child.kind === "suite") {
          await runSuite(child.node, inner);
          continue;
        }
        await runTest(child.node, suitePath, skip, focus, setupFailure);
      }

      if (runHooks) {
        await invokeTeardownHooks(node.afterAll);
      }

      if (shouldTrack) {
        await dispatchSuiteEnd({
          title: node.title,
          ancestors: context.path,
          path: suitePath,
          ...(node.metadata?.kind ? { kind: node.metadata.kind } : {}),
          ...(node.metadata?.keyword ? { keyword: node.metadata.keyword } : {}),
        });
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
      skipBranch: boolean,
      focusBranch: boolean,
      setupFailure: Error | undefined
    ): Promise<void> {
      const suitePath = [...ancestors];
      const fullPath = [...suitePath, node.title];
      const fullName = fullPath.join(" › ");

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
        const skipped = skipRequestedByCurrentTest();
        if (skipped && !options.dryRun) {
          await record({
            status: "skipped",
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
          error: error instanceof Error ? error : new Error(String(error)),
        });
      } finally {
        currentTestName = undefined;
        skippedCurrentTest = undefined;
        reportedOutcome = undefined;
      }
    }

    async function record(report: ScenarioReport): Promise<void> {
      state.total += 1;
      switch (report.status) {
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
      await dispatchTestResult({ result: report });
    }

    async function dispatchRunStart(event: RunStartEvent): Promise<void> {
      for (const reporter of reporters) {
        if (typeof reporter.onRunStart === "function") {
          await reporter.onRunStart(event);
        }
      }
    }

    async function dispatchSuiteStart(event: SuiteLifecycleEvent): Promise<void> {
      for (const reporter of reporters) {
        if (typeof reporter.onSuiteStart === "function") {
          await reporter.onSuiteStart(event);
        }
      }
    }

    async function dispatchSuiteEnd(event: SuiteLifecycleEvent): Promise<void> {
      for (const reporter of reporters) {
        if (typeof reporter.onSuiteEnd === "function") {
          await reporter.onSuiteEnd(event);
        }
      }
    }

    async function dispatchTestResult(event: TestResultEvent): Promise<void> {
      for (const reporter of reporters) {
        if (typeof reporter.onTestResult === "function") {
          await reporter.onTestResult(event);
        }
      }
    }

    async function dispatchRunEnd(event: RunEndEvent): Promise<void> {
      for (const reporter of reporters) {
        if (typeof reporter.onRunEnd === "function") {
          await reporter.onRunEnd(event);
        }
      }
    }
  }

  return {
    runtime,
    hookLogger,
    async execute(): Promise<RuntimeSummary> {
      return execute();
    },
  };
}
