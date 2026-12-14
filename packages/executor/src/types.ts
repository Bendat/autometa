import type { ScenarioOutcome } from "@autometa/events";

export type HookHandler = () => void | Promise<void>;

export type SuiteFn = {
  (title: string, handler: () => void, timeout?: number): void;
  skip: SuiteFn;
  only: SuiteFn;
  concurrent?: SuiteFn;
  sequential?: SuiteFn;
};

export type TestFn = {
  (title: string, handler: () => void | Promise<void>, timeout?: number): void;
  skip: TestFn;
  only: TestFn;
  concurrent?: TestFn;
  sequential?: TestFn;
  todo?: (title: string, reason?: string) => void;
  pending?: (title: string, reason?: string) => void;
  /**
   * Declare a skipped test and say why, for a host that can show a reason beside a skipped test (the standalone
   * runtime). Optional: the executor falls back to `skip`, and Vitest, Jest and Playwright show a skipped test as
   * skipped with no reason. The reason is also on the scenario's events.
   */
  skipWithReason?: (title: string, reason: string) => void;
};

/** The feature an `onCollected` callback works for. */
export interface CollectionSource {
  /** The feature's name. */
  readonly feature: string;
  /** The feature file, when known. */
  readonly uri?: string;
}

/**
 * What a host that can show steps is told of the work it is running (D-135). `kind` says what it is: a Gherkin `step` (with its
 * `BeforeStep` and `AfterStep` hooks), a `hook` of any kind, or an `attempt` that is a retry or a repetition after the first
 * (`Retry 1`, `Repetition 2 of 5`), whose steps are its children.
 */
export interface HostStep {
  readonly kind: "step" | "hook" | "attempt";
  /** What the host shows: `Given the customer is Maya`, `Before: open the till`, `Retry 1`. */
  readonly title: string;
  /**
   * Where the host should point: a step's line in its feature file (`file` is the feature's uri, as the plan has it: relative
   * to the project root with forward slashes, so a host resolves it against its own project root), a hook's source (an absolute
   * file). An `attempt` has none.
   */
  readonly location?: { readonly file: string; readonly line: number; readonly column: number };
}

/**
 * What the executor needs from a host runner. `currentTestName()`, `skipCurrentTest()` and `reportOutcome()` take no test
 * identity: the executor calls them inside the async context of the test's own body (the function it gave to `test`), and
 * the steps, hooks and fixtures it runs are inside that context too. A runtime that runs tests one at a time may keep the
 * current test in a variable; a runtime that **runs tests at the same time** must answer from a context it opens around
 * each test (`AsyncLocalStorage` or the host's equivalent), or a skip or an outcome lands on the wrong test.
 */
export interface ExecutorRuntime {
  suite: SuiteFn;
  test: TestFn;
  beforeAll(handler: HookHandler, timeout?: number): void;
  afterAll(handler: HookHandler, timeout?: number): void;
  beforeEach(handler: HookHandler, timeout?: number): void;
  afterEach(handler: HookHandler, timeout?: number): void;
  /**
   * Registers work for the end of what the host keeps for a worker (D-111): the worker fixtures and `AfterAll` hooks of the
   * suite tree end there. Optional: absent, the executor asks for a root-level `afterAll` of the test file being registered,
   * which is the end of a worker where a worker is one test file (Vitest, Jest). Registering the same handler again, as every
   * feature of a worker does, must not run it twice.
   */
  afterWorker?(handler: HookHandler, timeout?: number): void;
  /**
   * The name of the test that is running, as the host knows it. Called from inside that test's async context (see
   * {@link ExecutorRuntime}), where a step or hook may call it too.
   */
  currentTestName(): string | undefined;
  /**
   * Report the running test as skipped, with `reason`, once its body has finished. Optional: the executor calls it at the
   * end of a scenario that ended pending (a `requires` the environment does not meet, or a step that is pending), so
   * the host's report shows a skipped test where a passed one would hide it. A host with no way to skip a running
   * test (Jest) leaves it out and shows the scenario as passed. It may throw: the host's own skip signal. Called inside the
   * test's async context (see {@link ExecutorRuntime}).
   */
  skipCurrentTest?(reason?: string): void;
  /**
   * Told what the run concludes about a scenario, once it has ended and before the host's test returns or throws: its
   * status (`passed`, `failed`, `inconclusive` and the rest) and the qualifiers that do not fit in one. Optional: a host
   * that has nowhere to put more than "passed" or "failed" leaves it out. The standalone runtime uses it to count and
   * print the statuses a thrown error cannot tell apart from `failed`. Called inside the test's async context (see
   * {@link ExecutorRuntime}), once for the scenario, with the last attempt's outcome.
   */
  reportOutcome?(outcome: ScenarioOutcome): void;
  /**
   * Call `callback` once every feature has been registered and before any test runs, and
   * wait for it. Optional: only a runtime that registers all features in one process before
   * running any can offer it (the standalone runtime); a host that cannot gets the events of a
   * feature where nothing runs while the feature file is collected, without waiting.
   * Callbacks run one at a time, in the order they were registered (so, features in the order
   * they were registered), each awaited before the next. `focused` says whether anything
   * registered is focused (`.only`), in which case the runtime skips every test that is not.
   * The executor uses it to report a feature where nothing runs, and a feature that focus in
   * another feature skips entirely. `source` names the feature the callback reports, so a
   * runtime that has to give up on a callback that throws can say which feature it was.
   */
  onCollected?(
    callback: (info: { readonly focused: boolean }) => void | Promise<void>,
    source?: CollectionSource
  ): void;
  /**
   * Whether this process should report a feature none of whose scenarios run while
   * the feature is collected. Optional, `true` when absent. A host that loads the
   * same test files in several processes returns `true` in one of them only, so the
   * feature is reported once, not once per process (Playwright loads files in its
   * runner process and again in every worker).
   */
  reportsSkippedFeatures?(): boolean;
  /**
   * Whether a focused suite (`.only`) focuses the run only when one of its tests will run.
   * Optional, `false` when absent: Vitest, Playwright and the standalone runtime focus on the
   * suite itself, so a `.only` suite whose scenarios are all excluded still makes them skip
   * everything outside it. Jest does not (a `describe.only` of skipped tests focuses nothing).
   * The executor uses it to tell which scenarios of a feature the host will actually run.
   */
  readonly focusRequiresRunnableTest?: boolean;
  /**
   * Report a feature that could not be loaded as a failure that no focus (`.only`), skip or
   * mode applies to: the user did not choose to run it, so it can neither be skipped nor hide
   * behind another feature's focus. Optional: a host that fails the feature's file while it is
   * collected (Vitest, Jest, Playwright) has no use for it. The standalone runtime offers it.
   */
  loadFailure?(title: string, error: Error): void;
  /**
   * Runs `body` as a step of the host's own report: Playwright's `test.step`. Optional: the executor runs each Gherkin step
   * (its `BeforeStep` hooks, its handler, its `AfterStep` hooks), each hook of any kind and each attempt after the first inside
   * it, and a host without it gets the work run directly, exactly as before. It must run `body` once, return what it
   * returns and throw what it throws; it may show a failure on the step it came from.
   */
  step?<T>(step: HostStep, body: () => Promise<T>): Promise<T>;
  /**
   * Shows `step` as skipped, without running anything: a step that did not run because an earlier step failed, ended the
   * scenario or left it pending. Optional, and called only on a runtime that has `step`. Called after the step that stopped the
   * scenario has ended, and before its failure leaves the test.
   */
  skippedStep?(step: HostStep): void | Promise<void>;
  /**
   * Whether this runtime writes to the terminal itself, so the executor may capture the console (D-134 item 5): while a step
   * or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` become log entries of that step, and the
   * runtime's report prints them under it. Optional, `false` when absent. Only the standalone runtime owns its terminal; a
   * host that captures the console itself (Vitest, Jest, Playwright) leaves it out, so Autometa patches nothing there.
   * `test.console` and `AUTOMETA_CONSOLE` switch it off for a run.
   */
  readonly ownsConsole?: boolean;
  warn?(message: string): void;
  logError?(error: Error): void;
}
