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
  warn?(message: string): void;
  logError?(error: Error): void;
}
