import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import type { ScenarioView } from "@autometa/messages/view";

/** What a step or hook of the host's report has gathered while it runs: the lines of its log entries. */
export interface StepLog {
  readonly lines: string[];
}

/**
 * What the Playwright runtime keeps between the events of a worker and the test that is running. One bridge per worker,
 * whichever copies of this package are loaded (an ES module build and a CommonJS one, or two installs): each copy
 * subscribes to the shared event bus, so a flag or a step's log kept per copy would forward every attachment twice, and the
 * log a copy gathers would not be the one the other copy's step attaches.
 */
export interface Bridge {
  /** Whether a copy has subscribed to the events of this worker. */
  installed: boolean;
  /** The view of the scenario the running test ran, held until the test body has ended and can attach it to the test. */
  held: ScenarioView | undefined;
  /** The step or hook that is running, and what it has logged. */
  readonly current: AsyncLocalStorage<StepLog>;
}

const state = sharedState<Bridge>("@autometa/playwright-executor/bridge", 1, "@autometa/playwright-executor");

/** The worker's bridge: made by the first copy that asks, and the same for every other. */
export const bridge: Bridge = state.getOrCreate(() => ({ installed: false, held: undefined, current: new AsyncLocalStorage<StepLog>() }));

/**
 * The root of the project this worker loaded, as `@autometa/project` recorded it (D-114), read without importing it. A
 * feature's uri is relative to that folder, which is not the folder Playwright was started in when it was started in a
 * subfolder of the config's. Without a recorded root, the folder Playwright runs in.
 */
const projectRoot = sharedState<{ readonly root: string }>("@autometa/project/root", 2, "@autometa/playwright-executor");

export const projectRootOf = (): string => projectRoot.read()?.root ?? process.cwd();
