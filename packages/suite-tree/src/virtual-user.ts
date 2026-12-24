// Which virtual user of a load is running (performance-mode PF15): what says whose `vu` fixtures a world reads. A load
// runs each iteration inside {@link runAsVirtualUser}; no other run does, and there a `vu` fixture is a worker fixture.
// Shared state (D-114): the load and the suite may load different copies of this package.
import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

import { retryFailedBuilds } from "./fixture-runtime";

const storage = (): AsyncLocalStorage<string> =>
  sharedState<AsyncLocalStorage<string>>("@autometa/suite-tree/virtual-user", 1, "@autometa/suite-tree").getOrCreate(
    () => new AsyncLocalStorage<string>()
  );

/** The virtual user whose iteration this is, or `undefined` where no load runs one. */
export const currentVirtualUser = (): string | undefined => storage().getStore();

/**
 * Runs one iteration as the virtual user `user`: what it reads at `vu` scope is that user's, built on the first read and
 * kept for the user's later iterations. A fixture whose build failed in an earlier iteration is built again. A user's
 * iterations are run one after another; the users end with the process's scopes, before the worker's.
 */
export const runAsVirtualUser = async <T>(user: string, iteration: () => T | Promise<T>): Promise<T> =>
  storage().run(user, async () => {
    await retryFailedBuilds(user);
    return iteration();
  });
