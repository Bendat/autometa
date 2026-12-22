// What the host gives one test besides what the tree builds: on Playwright, `page`, `context`, `request` and
// `browserName` (D-192). The host runs the test's body inside `runWithHostFixtures`, and the suite tree's worlds read
// them from here. Shared state (D-114): the host and the tree may load different copies of this package.
import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

/** The fixtures of one test, by name. A name the test was not given is absent. */
export type HostFixtures = Readonly<Record<string, unknown>>;

const storage = (): AsyncLocalStorage<HostFixtures> =>
  sharedState<AsyncLocalStorage<HostFixtures>>("@autometa/executor/host-fixtures", 1, "@autometa/executor").getOrCreate(
    () => new AsyncLocalStorage<HostFixtures>()
  );

/** Runs one test's body with its fixtures, which everything the body starts can read. */
export const runWithHostFixtures = <T>(fixtures: HostFixtures, body: () => T): T => storage().run(fixtures, body);

/** The fixtures of the test that is running, or `undefined` on a host that gives none. */
export const currentHostFixtures = (): HostFixtures | undefined => storage().getStore();
