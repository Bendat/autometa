// What lives longer than a feature: the run, worker and virtual user scopes of the fixtures, and the hooks that belong
// to them (BeforeRun, BeforeAll, AfterAll, AfterRun). A host runs a process, so they are kept per process, as shared state
// (D-114): two copies of this package in one process (a bundled test file and a plain import) share them.
import { sharedState } from "@autometa/errors";
import { runHookScope } from "@autometa/executor/internal";

import { redacting } from "./env-runtime";
import { DEFAULT_SETTLE_GRACE_MS, ScopeStore } from "./fixture-scopes";
import { teardownFailuresOf, withTeardownOrigins, type TeardownOrigin } from "./teardown-failure";
import { inTeardownOf } from "./teardown-progress";
import type { NamedValues } from "./world-identity";

/**
 * An after-hook waiting for the end of the process's scopes. It carries what orders it among the others, because the
 * features that owe hooks finish in no particular order: a root-only feature may finish before one inside a group.
 */
export interface Pending {
  readonly level: "run" | "worker";
  /** The hook's `name` option, said when it fails. Optional, so an epoch another copy of the package filled is still read. */
  readonly name?: string;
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

/** One virtual user of a load (PF15): the `vu` scope of its iterations. */
export interface VirtualUser {
  readonly store: ScopeStore;
  /** The runner has no world for this scope, so the factories of the user's fixtures are handed this. */
  readonly raw: object;
  /** What `unique` made by name on the user's worlds, made when first asked. */
  names?: NamedValues;
}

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
  /** The virtual users of a load that have read a `vu` fixture, by id. Optional, as `workerNames` is, for the same reason. */
  users?: Map<string, VirtualUser>;
  /** What `unique` made by name on `vu` worlds where no load runs, so no virtual user holds them. */
  vuNames?: NamedValues;
  /** BeforeRun and BeforeAll hooks, by registration: each runs once, and later features wait for the same outcome. */
  readonly before: Map<object, Promise<void>>;
  /** AfterRun and AfterAll hooks, by registration. They end in teardown order (see `teardownOrder`), not the order they were added. */
  readonly after: Map<object, Pending>;
  /** The ending in progress. Hosts may ask for the end more than once at the same time (root afterAll hooks that run in parallel): they share it. */
  ending?: Promise<void>;
}

// Version 2: a scope's store tracks what it built (`trackBuilt`), for a virtual user's rebuild after a failed build. A
// version 1 store has no such method, so a process that holds both copies is refused (AM1021) rather than failing a
// fixture's cleanup with a TypeError.
const epochState = sharedState<Epoch>("@autometa/suite-tree/epoch", 2, "@autometa/suite-tree");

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

/** The virtual user `id` of this process, made the first time one of its `vu` fixtures is read. */
export const virtualUserOf = (id: string): VirtualUser => {
  const users = (epochOf().users ??= new Map());
  let user = users.get(id);
  if (user === undefined) {
    user = { store: new ScopeStore("vu", `virtual user ${id}`, [], DEFAULT_SETTLE_GRACE_MS, id), raw: {} };
    users.set(id, user);
  }
  return user;
};

/** Before a virtual user's iteration: what failed to be built for it is undone and forgotten, to be built again. */
export const retryFailedBuilds = async (id: string): Promise<void> => {
  const store = epochState.read()?.users?.get(id)?.store;
  if (store !== undefined) {
    await runHookScope(() => redacting(() => store.retryFailed()));
  }
};

/**
 * Ends the process's scopes: the virtual users' fixtures, the AfterAll hooks, the worker's fixtures, the AfterRun hooks, then the run's fixtures,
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
  const origins: TeardownOrigin[] = [];
  const attempt = async (work: () => Promise<void>, hook: "afterAll" | "afterRun" = "afterAll", name?: string): Promise<void> => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
      origins.push(...teardownFailuresOf(error, hook, name));
    }
  };
  // A virtual user is narrower than the worker: its fixtures end first, while what AfterAll takes down is still there.
  // The users share nothing of their own, so they end together, as they ran.
  await Promise.all(
    [...(epoch.users?.values() ?? [])].map(({ store }) => attempt(() => runHookScope(() => redacting(() => store.end()))))
  );
  // Sorted here, not taken in the order the features reported them: that is the order the features finished in.
  const hooks = [...epoch.after.values()].sort(teardownOrder);
  for (const level of ["worker", "run"] as const) {
    const kind = level === "run" ? "afterRun" : "afterAll";
    for (const hook of hooks.filter((entry) => entry.level === level)) {
      const place = { kind: "hook", name: hook.name ?? (level === "run" ? "AfterRun" : "AfterAll") } as const;
      await attempt(() => inTeardownOf(place, hook.run), kind, hook.name);
    }
    // The teardowns and cleanups of this scope run outside every hook the runner knows of, so they get a hook's scope here:
    // an assertion one of them forgets to await fails the end of the run, and does not surface later as an unhandled rejection.
    await attempt(() => runHookScope(() => redacting(() => epoch[level].end())), kind);
  }
  if (failures.length === 1) {
    throw withTeardownOrigins(failures[0], origins);
  }
  if (failures.length > 1) {
    // The failures are the error's `cause`, as they are for the executor's combined errors, so a host that reports each one on its own can.
    const combined = new Error(`${failures.length} things failed at the end of the run:\n${failures.map((error) => `  - ${error instanceof Error ? error.message : String(error)}`).join("\n")}`);
    Object.defineProperty(combined, "cause", { configurable: true, enumerable: false, writable: true, value: failures });
    throw withTeardownOrigins(combined, origins);
  }
}

/** Ends the process's scopes now, if any started: what the host calls when its last test is done (idempotent). */
export async function endCurrentEpoch(): Promise<void> {
  const epoch = epochState.read();
  if (epoch !== undefined) {
    await endEpoch(epoch);
  }
}
