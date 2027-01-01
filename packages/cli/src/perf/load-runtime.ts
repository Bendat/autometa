/**
 * The load runtime (design performance-mode PF40): an `ExecutorRuntime` that records the suites, scenarios and hooks
 * the executor registers, and runs nothing until a driver asks. A driver sets the suites up once, calls a scenario's
 * body as often as the load asks (each call is one iteration: its own world, state, hooks and ledger), and tears
 * the suites down at the end.
 *
 * Iterations run at the same time in one process. The executor calls `currentTestName`, `skipCurrentTest` and
 * `reportOutcome` inside the test's own async context (the contract in `@autometa/executor`'s `ExecutorRuntime`), so
 * each answer comes from the iteration's context here, never from a variable.
 *
 * Each iteration also runs as its virtual user, which is who holds the `vu` fixtures it reads (PF15). They end with the
 * suite tree's worker, in {@link LoadRuntime.tearDown}, which says what failed rather than throwing it: the load has
 * run, and its figures are not to be lost with it.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import { unrecorded } from "@autometa/assertions/internal";
import type { HookKind, ScenarioOutcome } from "@autometa/events";
import type { ExecutorRuntime, HookHandler, SuiteFn, TestFn } from "@autometa/executor";
import { runAsVirtualUser, teardownFailuresOf, type TeardownOrigin } from "@autometa/suite-tree/internal";

import { processTeardownFailures } from "./teardown";

/** What the driver says about an iteration as it starts it. */
export interface IterationStart {
  /** The virtual user running it, from 1 in its group; `0` for the smoke pass. */
  readonly vu: number;
  /** The group (PF45) whose user it is: each group numbers its own. Absent for the smoke pass. */
  readonly group?: string;
  /** Whether it is measured: the warm-up iteration of each scenario is not. */
  readonly timed: boolean;
  /** The period (PF54) the time it was due falls in: absent in none, and for what is not measured. */
  readonly period?: string;
}

/** An iteration as it runs: what the executor and the event listener read and write through its async context. */
export interface Iteration extends IterationStart {
  /** The scenario's full name, as the runtime registered it. */
  readonly scenario: string;
  /** Its feature's file, when the executor named it: two scenarios of one name in two features are told apart by it. */
  readonly uri?: string;
  /** The status the executor concluded (`reportOutcome`), or `skipped` (`skipCurrentTest`). */
  outcome?: string;
  /** Why it was skipped, when it was. */
  reason?: string;
}

/** What became of one iteration. `error` is what the scenario's body threw, if it threw. */
export interface IterationResult {
  /** The iteration as it ran: what listeners keyed their notes on. */
  readonly iteration: Iteration;
  readonly outcome?: string;
  readonly reason?: string;
  readonly error?: unknown;
}

/** A suite as a heading: its title and the metadata the executor gave it (`kind`, `keyword`). */
export interface LoadSuiteHeading {
  readonly title: string;
  readonly metadata?: unknown;
}

/** The file a feature's suite metadata names, if any. */
const uriOf = (metadata: unknown): string | undefined => {
  if (typeof metadata !== "object" || metadata === null) return undefined;
  const { kind, uri } = metadata as { kind?: unknown; uri?: unknown };
  return kind === "feature" && typeof uri === "string" ? uri : undefined;
};

/**
 * A scenario's identity in a load: its feature's file and its full name, which holds the rule's title when it is in a
 * rule. So two scenarios of one name in two features are two scenarios, and two of one name in one feature are told
 * apart by their rules, as the report's history key tells them apart (D-196). Without a file, the full name alone.
 */
export const loadScenarioId = (scenario: { readonly uri?: string | undefined; readonly fullName: string }): string =>
  scenario.uri === undefined ? scenario.fullName : `${scenario.uri}#${scenario.fullName}`;

/** A scenario the load can run. */
export interface LoadScenario {
  readonly name: string;
  /** The titles of the suites above it, outermost first. */
  readonly path: readonly string[];
  readonly suites: readonly LoadSuiteHeading[];
  /** Its full name: the path and the name, joined as the terminal report joins them. */
  readonly fullName: string;
  /** Its feature's file, as the executor named it in the feature's suite metadata. */
  readonly uri?: string;
  /** Its tags, the feature's, rule's and examples' included, as the executor registered it. Empty when it said none. */
  readonly tags: readonly string[];
  /** For an outline's row: the outline it belongs to, so the rows can share the outline's weight. */
  readonly outlineId?: string;
  /** The id of the pickle it runs, when the executor named it. */
  readonly pickleId?: string;
  readonly body: () => void | Promise<void>;
}

/** A feature that could not be loaded (`loadFailure`). */
export interface LoadFailure {
  readonly title: string;
  readonly error: Error;
}

interface SuiteNode {
  readonly heading: LoadSuiteHeading;
  readonly beforeAll: HookHandler[];
  readonly afterAll: HookHandler[];
  readonly suites: SuiteNode[];
}

const iterations = new AsyncLocalStorage<Iteration>();

/** The virtual user of the smoke pass. */
export const SMOKE_USER_ID = "smoke";

/** Which virtual user an iteration is of, across the process: the smoke pass has one of its own. */
const virtualUserId = ({ vu, group }: IterationStart): string => (vu === 0 ? SMOKE_USER_ID : `${group ?? "default"}/${vu}`);

/** The iteration whose async context this is, or `undefined` outside one. */
export const currentIteration = (): Iteration | undefined => iterations.getStore();

type SuiteWithMetadata = SuiteFn & { __withMetadata?: (metadata: unknown, register: () => void) => void };

/** What the executor tells a runtime about a test as it registers it (`TestMetadata` in `@autometa/executor`). */
interface TestMetadata {
  readonly tags?: readonly string[];
  readonly outlineId?: string;
  readonly pickleId?: string;
}

type TestWithMetadata = TestFn & { __withMetadata?: (metadata: TestMetadata, register: () => void) => void };

export interface LoadRuntime {
  /** What the executor registers with: hand it to `registerFeatures` as the runtime. */
  readonly runtime: ExecutorRuntime;
  /** The scenarios registered so far, in registration order. */
  scenarios(): readonly LoadScenario[];
  /** The features that failed to load. */
  loadFailures(): readonly LoadFailure[];
  /**
   * Narrows set-up and tear-down to the suites above these scenarios, the load's: a feature or rule with none of them
   * runs none of its hooks. The hooks outside every suite still run. Without it, every suite is set up.
   */
  keep(scenarios: readonly LoadScenario[]): void;
  /**
   * Runs every kept suite's `beforeAll` hooks, outer suites first, each suite before the next. Rejects with what the first to
   * fail threw, once its suite's other hooks have run; {@link LoadRuntime.tearDown} then ends what was set up.
   */
  setUp(): Promise<void>;
  /**
   * Runs every suite's `afterAll` hooks, inner suites first, then each `afterWorker` hook once: all of them, whatever
   * fails. Resolves with what failed, masked here, in the process it happened in; it never rejects.
   */
  tearDown(): Promise<readonly TeardownOrigin[]>;
  /**
   * Runs one iteration of `scenario` in an async context of its own, and resolves with how it ended; it never rejects
   * with what the scenario threw. `during` runs inside the same context first, for a caller that opens its own state.
   */
  iterate(scenario: LoadScenario, start: IterationStart, during?: () => void): Promise<IterationResult>;
}

export interface LoadRuntimeOptions {
  /** `"all"` records the assertions of warm-up and timed iterations too (`perf.assertionRecords`). */
  readonly assertionRecords?: "smoke" | "all";
}

export function createLoadRuntime(options: LoadRuntimeOptions = {}): LoadRuntime {
  const recordsAll = options.assertionRecords === "all";
  const root: SuiteNode = { heading: { title: "(root)" }, beforeAll: [], afterAll: [], suites: [] };
  const scenarios: LoadScenario[] = [];
  const failures: LoadFailure[] = [];
  const afterWorker = new Set<HookHandler>();
  let current = root;
  let headings: LoadSuiteHeading[] = [];
  // The suites above each scenario, outermost first, for `keep`; and those kept, when it was called.
  let nodes: SuiteNode[] = [];
  const above = new Map<LoadScenario, readonly SuiteNode[]>();
  let kept: ReadonlySet<SuiteNode> | undefined;
  const isKept = (node: SuiteNode): boolean => kept === undefined || kept.has(node);
  let pendingMetadata: unknown;
  let testMetadata: TestMetadata | undefined;

  const register = (title: string, body: (() => void) | undefined): void => {
    // Read, not cleared: the executor wraps each suite it registers in `__withMetadata`, as the CLI runtime expects.
    const heading: LoadSuiteHeading = pendingMetadata === undefined ? { title } : { title, metadata: pendingMetadata };
    const node: SuiteNode = { heading, beforeAll: [], afterAll: [], suites: [] };
    current.suites.push(node);
    const [previous, previousHeadings, previousNodes] = [current, headings, nodes];
    current = node;
    headings = [...headings, heading];
    nodes = [...nodes, node];
    try {
      body?.();
    } finally {
      current = previous;
      headings = previousHeadings;
      nodes = previousNodes;
    }
  };

  // A skipped suite registers nothing: none of its scenarios is part of the load.
  const suite = ((title: string, body: () => void) => register(title, body)) as SuiteWithMetadata;
  suite.skip = ((title: string) => register(title, undefined)) as unknown as SuiteFn;
  suite.only = suite;
  suite.concurrent = suite;
  suite.sequential = suite;
  suite.__withMetadata = (metadata, registerSuite) => {
    const previous = pendingMetadata;
    pendingMetadata = metadata;
    try {
      registerSuite();
    } finally {
      pendingMetadata = previous;
    }
  };

  const test = ((name: string, body: () => void | Promise<void>) => {
    const path = headings.map((heading) => heading.title);
    const uri = headings.map((heading) => uriOf(heading.metadata)).find((each) => each !== undefined);
    const scenario: LoadScenario = {
      name,
      path,
      suites: headings,
      fullName: [...path, name].join(" › "),
      ...(uri !== undefined ? { uri } : {}),
      tags: [...(testMetadata?.tags ?? [])],
      ...(testMetadata?.outlineId !== undefined ? { outlineId: testMetadata.outlineId } : {}),
      ...(testMetadata?.pickleId !== undefined ? { pickleId: testMetadata.pickleId } : {}),
      body,
    };
    scenarios.push(scenario);
    above.set(scenario, nodes);
  }) as TestWithMetadata;
  test.__withMetadata = (metadata, registerTest) => {
    const previous = testMetadata;
    testMetadata = metadata;
    try {
      registerTest();
    } finally {
      testMetadata = previous;
    }
  };
  // What the executor will not run (the tag filter, a skip mode, no steps) is not part of the load.
  const notInTheLoad = (() => undefined) as unknown as TestFn;
  test.skip = notInTheLoad;
  test.only = test;
  test.concurrent = test;
  test.sequential = test;
  test.todo = () => undefined;
  test.pending = () => undefined;
  test.skipWithReason = () => undefined;

  const runtime: ExecutorRuntime = {
    suite,
    test,
    // The load writes the terminal, so a step's console output is its log entry: kept with an exemplar, else dropped (PF23).
    ownsConsole: true,
    beforeAll: (handler) => void current.beforeAll.push(handler),
    afterAll: (handler) => void current.afterAll.push(handler),
    // Scenario-level hooks are the executor's own, inside the scenario's body; a host's per-test hooks have no use here.
    beforeEach: () => undefined,
    afterEach: () => undefined,
    afterWorker: (handler) => void afterWorker.add(handler),
    currentTestName: () => iterations.getStore()?.scenario,
    skipCurrentTest: (reason) => {
      const iteration = iterations.getStore();
      if (iteration) {
        iteration.outcome = "skipped";
        if (reason !== undefined) iteration.reason = reason;
      }
    },
    reportOutcome: (outcome: ScenarioOutcome) => {
      const iteration = iterations.getStore();
      if (iteration && iteration.outcome !== "skipped") iteration.outcome = outcome.status;
    },
    loadFailure: (title, error) => void failures.push({ title, error }),
  };

  // As a standalone run sets a suite up: each of its hooks runs, whatever fails, and nothing beneath a suite that failed
  // is set up. What the first to fail threw is thrown.
  const setUpSuite = async (node: SuiteNode): Promise<void> => {
    let failed: { readonly error: unknown } | undefined;
    for (const hook of node.beforeAll) {
      try {
        // eslint-disable-next-line no-await-in-loop -- hooks run one after another, as on every host
        await hook();
      } catch (error) {
        failed ??= { error };
      }
    }
    if (failed) throw failed.error;
    for (const child of node.suites.filter(isKept)) {
      // eslint-disable-next-line no-await-in-loop
      await setUpSuite(child);
    }
  };

  /** Runs a tear-down hook; what it failed at goes to `failed`, under `hook` when the error does not say. */
  const attempt = async (run: HookHandler, hook: HookKind, failed: TeardownOrigin[]): Promise<void> => {
    try {
      await run();
    } catch (error) {
      failed.push(...teardownFailuresOf(error, hook));
    }
  };

  const tearDownSuite = async (node: SuiteNode, failed: TeardownOrigin[]): Promise<void> => {
    for (const child of node.suites.filter(isKept).reverse()) {
      // eslint-disable-next-line no-await-in-loop
      await tearDownSuite(child, failed);
    }
    const { kind } = (node.heading.metadata ?? {}) as { kind?: unknown };
    for (const hook of [...node.afterAll].reverse()) {
      // eslint-disable-next-line no-await-in-loop
      await attempt(hook, kind === "rule" ? "afterRule" : "afterFeature", failed);
    }
  };

  return {
    runtime,
    scenarios: () => scenarios,
    loadFailures: () => failures,
    keep: (load) => {
      kept = new Set(load.flatMap((scenario) => above.get(scenario) ?? []));
    },
    setUp: () => setUpSuite(root),
    tearDown: async () => {
      const failed: TeardownOrigin[] = [];
      await tearDownSuite(root, failed);
      for (const hook of afterWorker) {
        // eslint-disable-next-line no-await-in-loop
        await attempt(hook, "afterAll", failed);
      }
      return processTeardownFailures(failed);
    },
    iterate: (scenario, start, during) => {
      const iteration: Iteration = {
        ...start,
        scenario: scenario.fullName,
        ...(scenario.uri !== undefined ? { uri: scenario.uri } : {}),
      };
      return iterations.run(iteration, async (): Promise<IterationResult> => {
        during?.();
        let error: unknown;
        let threw = false;
        try {
          const user = virtualUserId(start);
          // Only the smoke pass records its assertions, for its report: a record finds where its assertion was
          // written, which over a load would cost more than the step it is in. Warm-up runs as the load does.
          // A load asked to record them all pays that.
          const run = () => runAsVirtualUser(user, scenario.body);
          await (recordsAll || user === SMOKE_USER_ID ? run() : unrecorded(run));
        } catch (thrown) {
          threw = true;
          error = thrown;
        }
        return {
          iteration,
          ...(iteration.outcome !== undefined ? { outcome: iteration.outcome } : {}),
          ...(iteration.reason !== undefined ? { reason: iteration.reason } : {}),
          ...(threw ? { error } : {}),
        };
      });
    },
  };
}
