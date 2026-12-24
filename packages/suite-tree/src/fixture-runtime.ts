// What lives longer than a feature: the run and worker scopes of the fixtures, and the hooks that belong to them
// (BeforeRun, BeforeAll, AfterAll, AfterRun). A host runs a process, so both scopes are kept per process, as shared state
// (D-114): two copies of this package in one process (a bundled test file and a plain import) share them.
import { sharedState } from "@autometa/errors";
import { runHookScope } from "@autometa/executor/internal";

import { redacting } from "./env-runtime";
import { ScopeStore } from "./fixture-scopes";
import type { NamedValues } from "./world-identity";

/**
 * An after-hook waiting for the end of the process's scopes. It carries what orders it among the others, because the
 * features that owe hooks finish in no particular order: a root-only feature may finish before one inside a group.
 */
export interface Pending {
  readonly level: "run" | "worker";
  readonly run: () => Promise<void>;
  /** The hook's `order` option, or the default of process hooks (the lowest, so a hook with an explicit order is torn down first). */
  readonly order: number;
  /** How far down the tree the hook's node is: a group's hook ends before the root's. */
  readonly depth: number;
  /** Where the hook was registered: of two hooks otherwise equal, the one registered last ends first. */
  readonly sequence: number;
}

/** The order process after-hooks end in: the reverse of the order they were set up (D-63). */
const teardownOrder = (a: Pending, b: Pending): number => b.order - a.order || b.depth - a.depth || b.sequence - a.sequence;

/** The scopes of one process, from the first thing that needs them until the last feature that registered is done. */
export interface Epoch {
  readonly run: ScopeStore;
  readonly worker: ScopeStore;
  /** The runner has no world for these scopes, so the hooks and factories of the scope are handed these. */
  readonly runRaw: object;
  readonly workerRaw: object;
  /**
   * What `unique` made by name on the worker's worlds, made when first asked. Optional, so an epoch another copy of the
   * package started is still read (the state keeps its version).
   */
  workerNames?: NamedValues;
  /** BeforeRun and BeforeAll hooks, by registration: each runs once, and later features wait for the same outcome. */
  readonly before: Map<object, Promise<void>>;
  /** AfterRun and AfterAll hooks, by registration. They end in teardown order (see `teardownOrder`), not the order they were added. */
  readonly after: Map<object, Pending>;
  /** The ending in progress. Hosts may ask for the end more than once at the same time (root afterAll hooks that run in parallel): they share it. */
  ending?: Promise<void>;
}

const epochState = sharedState<Epoch>("@autometa/suite-tree/epoch", 1, "@autometa/suite-tree");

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
  return epochState.getOrCreate(start);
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
      if (epochState.read() === epoch) {
        epochState.clear();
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
  // Sorted here, not taken in the order the features reported them: that is the order the features finished in.
  const hooks = [...epoch.after.values()].sort(teardownOrder);
  for (const level of ["worker", "run"] as const) {
    for (const hook of hooks.filter((entry) => entry.level === level)) {
      await attempt(hook.run);
    }
    // The teardowns and cleanups of this scope run outside every hook the runner knows of, so they get a hook's scope here:
    // an assertion one of them forgets to await fails the end of the run, and does not surface later as an unhandled rejection.
    await attempt(() => runHookScope(() => redacting(() => epoch[level].end())));
  }
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    // The failures are the error's `cause`, as they are for the executor's combined errors, so a host that reports each one on its own can.
    const combined = new Error(`${failures.length} things failed at the end of the run:\n${failures.map((error) => `  - ${error instanceof Error ? error.message : String(error)}`).join("\n")}`);
    Object.defineProperty(combined, "cause", { configurable: true, enumerable: false, writable: true, value: failures });
    throw combined;
  }
}

/** Ends the process's scopes now, if any started: what the host calls when its last test is done (idempotent). */
export async function endCurrentEpoch(): Promise<void> {
  const epoch = epochState.read();
  if (epoch !== undefined) {
    await endEpoch(epoch);
  }
}
