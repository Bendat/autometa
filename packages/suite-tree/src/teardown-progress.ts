// What a tear-down is inside while it runs (D-228): the fixture or hook, so a load whose tear-down is still running when
// its grace runs out can say which. Only a watched tear-down is followed; the rest of the process is not. The store is
// shared state, so what one copy of this package enters, another copy's watch sees.
import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

/** A fixture's cleanups, or a hook, by its name. */
export interface TeardownPlace {
  readonly kind: "fixture" | "hook";
  readonly name: string;
}

/** A tear-down followed as it runs. */
export interface TeardownWatch {
  /** Runs `work`, following what it tears down. */
  run<T>(work: () => Promise<T>): Promise<T>;
  /** The innermost fixture or hook running now: the one entered last of those not yet over. */
  current(): TeardownPlace | undefined;
}

interface Entered {
  readonly place: TeardownPlace;
}

const storage = (): AsyncLocalStorage<Entered[]> =>
  sharedState<AsyncLocalStorage<Entered[]>>("@autometa/suite-tree/teardown-progress", 1, "@autometa/suite-tree").getOrCreate(
    () => new AsyncLocalStorage<Entered[]>()
  );

export function watchTeardown(): TeardownWatch {
  const entered: Entered[] = [];
  return {
    run: (work) => storage().run(entered, work),
    current: () => entered.at(-1)?.place,
  };
}

/** Runs `work` as `place`, for the tear-down watched, if any, to see while it runs. */
export async function inTeardownOf<T>(place: TeardownPlace, work: () => Promise<T> | T): Promise<T> {
  const entered = storage().getStore();
  if (entered === undefined) return work();
  const entry: Entered = { place };
  entered.push(entry);
  try {
    return await work();
  } finally {
    entered.splice(entered.indexOf(entry), 1);
  }
}
