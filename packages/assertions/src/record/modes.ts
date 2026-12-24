import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";

/** What the assertions made inside a call leave on the step: nothing, or a record without any value. */
export interface RecordMode {
  /** No record at all: the assertion is an implementation detail of one that is recorded, or a probe. */
  readonly silent: boolean;
  /** A record with no expected text, compared value, diff or location: only that the matcher ran and whether it held. */
  readonly withheld: boolean;
}

const RECORDED: RecordMode = { silent: false, withheld: false };
const SILENT: RecordMode = { silent: true, withheld: false };
const SILENT_WITHHELD: RecordMode = { silent: true, withheld: true };

const modes = sharedState<AsyncLocalStorage<RecordMode>>("@autometa/assertions/record-mode", 1, "@autometa/assertions");

const storage = (): AsyncLocalStorage<RecordMode> => modes.getOrCreate(() => new AsyncLocalStorage<RecordMode>());

export const recordMode = (): RecordMode => modes.read()?.getStore() ?? RECORDED;

/** Runs `run` so that no assertion inside it is recorded, in what it awaits too. */
export function unrecorded<R>(run: () => R): R {
  return storage().run(recordMode().withheld ? SILENT_WITHHELD : SILENT, run);
}

/**
 * Runs `run` so that the assertions inside it are recorded without any value. For a caller that compares values it must
 * not show and writes its own masked failure (`@autometa/http`'s steps).
 */
export function withoutValues<R>(run: () => R): R {
  return storage().run({ ...recordMode(), withheld: true }, run);
}
