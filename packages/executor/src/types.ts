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
  failing?: TestFn;
  fails?: TestFn;
  todo?: (title: string, reason?: string) => void;
  pending?: (title: string, reason?: string) => void;
};

export interface ExecutorRuntime {
  suite: SuiteFn;
  test: TestFn;
  beforeAll(handler: HookHandler, timeout?: number): void;
  afterAll(handler: HookHandler, timeout?: number): void;
  beforeEach(handler: HookHandler, timeout?: number): void;
  afterEach(handler: HookHandler, timeout?: number): void;
  currentTestName(): string | undefined;
  retry?(count: number): void;
  /**
   * Hand the runtime work that was started while a feature was being collected
   * (the events of a feature none of whose scenarios run) so it can wait for it
   * before the run ends. Optional: when absent the work is not awaited, which is
   * fine for listeners that finish synchronously.
   */
  track?(work: Promise<unknown>): void;
  /**
   * Call `callback` once every feature has been registered and before any test runs, and
   * wait for it. Optional: only a runtime that registers all features in one process before
   * running any can offer it (the standalone runtime). `focused` says whether anything
   * registered is focused (`.only`), in which case the runtime skips every test that is not.
   * The executor uses it to report a feature that focus in another feature skips entirely.
   */
  onCollected?(
    callback: (info: { readonly focused: boolean }) => void | Promise<void>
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
  warn?(message: string): void;
  logError?(error: Error): void;
}
