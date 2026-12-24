import { sharedState } from "@autometa/errors";

/**
 * The seam with the runner (design HC7). The executor publishes the running step's context and its
 * `attach` function as shared state (D-114, `@autometa/executor/attach-api`); this file reads them, so
 * `@autometa/http` imports nothing from the runner and a standalone client sees neither (the state is
 * unset and the ledger does nothing).
 */

/** The part of the executor's attachment context the ledger reads. */
export interface LedgerContext {
  readonly pickle?: object & { readonly id: string; readonly name?: string; readonly uri?: string };
  /** One object for each attempt of the scenario (a retry or a repetition shares the pickle but not this). Absent from a runner that has none. */
  readonly attempt?: object;
  readonly step?: { readonly id: string; readonly keyword: string; readonly text: string };
  readonly hook?: unknown;
}

interface AttachApi {
  tryGetAttachmentContext(): LedgerContext | undefined;
  attach(data: string, mediaType: string, options?: { name?: string }): Promise<void>;
}

const attachApiState = sharedState<AttachApi>("@autometa/executor/attach-api", 1, "@autometa/http");

function attachApi(): AttachApi | undefined {
  return attachApiState.read();
}

/**
 * The context of the step or hook running now, when there is one a record can be attached to: a
 * run is active and the scenario is known. `undefined` standalone, outside a step, after the step
 * has ended, and in a hook that has no scenario (a feature hook).
 */
export function currentLedgerContext(): LedgerContext | undefined {
  const context = attachApi()?.tryGetAttachmentContext();
  return context?.pickle ? context : undefined;
}

/** Attaches `body` to the running step or hook, under `name` when one is given. Does nothing when there is no run. */
export async function attachToCurrent(body: string, mediaType: string, name?: string): Promise<void> {
  await attachApi()?.attach(body, mediaType, name === undefined ? {} : { name });
}
