// What lives longer than a feature: the run and worker scopes of the fixtures, and the hooks that belong to them
// (BeforeRun, BeforeAll, AfterAll, AfterRun). A host runs a process, so both scopes are kept per process, on `globalThis`
// under a registered symbol: two copies of this package in one process (a bundled test file and a plain import) share them.
import { ScopeStore } from "./fixture-scopes";

/** An after-hook waiting for the end of the process's scopes. */
interface Pending {
  readonly level: "run" | "worker";
  readonly run: () => Promise<void>;
}

/** The scopes of one process, from the first thing that needs them until the last feature that registered is done. */
export interface Epoch {
  readonly run: ScopeStore;
  readonly worker: ScopeStore;
  /** The runner has no world for these scopes, so the hooks and factories of the scope are handed these. */
  readonly runRaw: object;
  readonly workerRaw: object;
  /** BeforeRun and BeforeAll hooks, by registration: each runs once, and later features wait for the same outcome. */
  readonly before: Map<object, Promise<void>>;
  /** AfterRun and AfterAll hooks, by registration, in the order their feature finished. */
  readonly after: Map<object, Pending>;
  /** The ending in progress. Hosts may ask for the end more than once at the same time (root afterAll hooks that run in parallel): they share it. */
  ending?: Promise<void>;
}

const KEY = Symbol.for("@autometa/suite-tree/epoch");
const holder = globalThis as unknown as Record<symbol, Epoch | undefined>;

const start = (): Epoch => ({
  run: new ScopeStore("run", "the run"),
  worker: new ScopeStore("worker", "the worker"),
  runRaw: {},
  workerRaw: {},
  before: new Map(),
  after: new Map(),
});

/** The scopes of this process. After {@link endEpoch} the next call starts new ones (a Playwright worker runs several files). */
export const epochOf = (): Epoch => {
  holder[KEY] ??= start();
  return holder[KEY] as Epoch;
};

/**
 * Ends the process's scopes: the AfterAll hooks, the worker's fixtures, the AfterRun hooks, then the run's fixtures,
 * each in the reverse of the order they were set up. Everything runs; what failed is reported together.
 */
export function endEpoch(epoch: Epoch): Promise<void> {
  // One ending per epoch: a second caller, while the first is still running the hooks, waits for the same one. Only the
  // first caller gets its failure: the others (the parallel root afterAll hooks of a file) resolve, so it is reported once.
  if (epoch.ending !== undefined) {
    return epoch.ending.then(() => undefined, () => undefined);
  }
  epoch.ending = (async () => {
    try {
      await endScopes(epoch);
    } finally {
      // After the hooks ran: they read the scopes that are ending, not new ones.
      if (holder[KEY] === epoch) {
        delete holder[KEY];
      }
    }
  })();
  return epoch.ending;
}

async function endScopes(epoch: Epoch): Promise<void> {
  const failures: unknown[] = [];
  const attempt = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  const hooks = [...epoch.after.values()].reverse();
  for (const level of ["worker", "run"] as const) {
    for (const hook of hooks.filter((entry) => entry.level === level)) {
      await attempt(hook.run);
    }
    await attempt(() => epoch[level].end());
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new Error(`${failures.length} things failed at the end of the run:\n${failures.map((error) => `  - ${error instanceof Error ? error.message : String(error)}`).join("\n")}`);
  }
}

/** Ends the process's scopes now, if any started: what the host calls when its last test is done (idempotent). */
export async function endCurrentEpoch(): Promise<void> {
  const epoch = holder[KEY];
  if (epoch !== undefined) {
    await endEpoch(epoch);
  }
}
