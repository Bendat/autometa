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
   * Whether this process should report a feature none of whose scenarios run while
   * the feature is collected. Optional, `true` when absent. A host that loads the
   * same test files in several processes returns `true` in one of them only, so the
   * feature is reported once, not once per process (Playwright loads files in its
   * runner process and again in every worker).
   */
  reportsSkippedFeatures?(): boolean;
  warn?(message: string): void;
  logError?(error: Error): void;
}
