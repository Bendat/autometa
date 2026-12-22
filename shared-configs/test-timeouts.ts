/**
 * The timeout of a test (or hook) that runs the TypeScript type checker: it builds a whole program, synchronously.
 * That takes seconds alone and many times that under coverage on a busy CI runner, where Vitest still counts it
 * against the test. High enough to leave room for that, and still ends a test that hangs.
 */
export const COMPILE_TIMEOUT_MS = 180_000;
