/**
 * Work that has to wait for the end of what the host runs: a Vitest or Jest test file, a Playwright worker process, the
 * standalone run. A feature's own `afterAll` runs when that feature ends, and a host may run several features in one
 * process, so something that outlives a feature (the suite tree's worker and run fixtures) asks for the end of the
 * host's worker here instead: a root-level `afterAll` of the test file, or `ExecutorRuntime.afterWorker` where the
 * runtime has one (Playwright, D-111). The handlers are kept on `globalThis`, so two copies of the package agree.
 */
const KEY = Symbol.for("@autometa/executor/host-end");
const holder = globalThis as unknown as Record<symbol, Set<() => unknown> | undefined>;

const handlers = (): Set<() => unknown> => {
  holder[KEY] ??= new Set();
  return holder[KEY] as Set<() => unknown>;
};

/**
 * Asks for `handler` to run when the host ends. It is called by every root-level `afterAll` the executor registers (one
 * per feature), so it must be safe to call again, and it is kept: a later file of the same worker runs it again.
 */
export function onHostEnd(handler: () => unknown): void {
  handlers().add(handler);
}

export const hasHostEnd = (): boolean => handlers().size > 0;

/** Runs every handler, in the order they were added, and reports the ones that failed together. */
export async function runHostEnd(): Promise<void> {
  const failures: unknown[] = [];
  for (const handler of [...handlers()]) {
    try {
      await handler();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    const combined = new Error(`${failures.length} things failed at the end of the run:\n${failures.map((error) => `  - ${error instanceof Error ? error.message : String(error)}`).join("\n")}`);
    Object.defineProperty(combined, "cause", { configurable: true, enumerable: false, writable: true, value: failures });
    throw combined;
  }
}
