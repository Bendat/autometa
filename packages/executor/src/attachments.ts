import { AsyncLocalStorage } from "node:async_hooks";

import type { HookDescriptor } from "@autometa/events";
import { getEventEmitter } from "@autometa/events";
import type { SimplePickle, SimplePickleStep } from "@autometa/gherkin";

/**
 * What an attachment made right now belongs to: the scenario's pickle, and the step or hook
 * that is running. The executor installs it around each step handler and hook handler.
 */
export interface AttachmentContext {
  readonly pickle?: SimplePickle;
  readonly step?: SimplePickleStep;
  readonly hook?: HookDescriptor;
  readonly hookId?: string;
}

const ATTACHMENT_CONTEXT_KEY = "__AUTOMETA_EXECUTOR_ATTACHMENT_CONTEXT__";

type GlobalWithAttachmentContext = typeof globalThis & {
  [ATTACHMENT_CONTEXT_KEY]?: AsyncLocalStorage<AttachmentContext>;
};

const globalTarget = globalThis as GlobalWithAttachmentContext;

// Kept on globalThis, like the world context, so a second copy of the executor shares it.
const getOrCreateStorage = (): AsyncLocalStorage<AttachmentContext> => {
  const existing = globalTarget[ATTACHMENT_CONTEXT_KEY];
  if (existing) {
    return existing;
  }
  const created = new AsyncLocalStorage<AttachmentContext>();
  globalTarget[ATTACHMENT_CONTEXT_KEY] = created;
  return created;
};

const storage = getOrCreateStorage();

/** Runs `run` so that attachments made inside it belong to `context`. */
export function runWithAttachmentContext<T>(context: AttachmentContext, run: () => T): T {
  return storage.run(context, run);
}

/** The context of the step or hook that is running, or `undefined` outside one. */
export function tryGetAttachmentContext(): AttachmentContext | undefined {
  return storage.getStore();
}

/** Options for {@link attach}. */
export interface AttachOptions {
  /** A short name for display, for example `"order payload"`. */
  readonly name?: string;
  /** A file name to use when the attachment is saved, for example `"order.json"`. */
  readonly fileName?: string;
}

/**
 * Attaches data to the step or hook that is running, as an `attachment` event. Text is stored
 * as is; a `Uint8Array` or `Buffer` is stored as base64. Media types starting with
 * `application/vnd.autometa.` are Autometa's own records.
 *
 * Awaiting the returned promise makes sure every listener has seen the attachment. Outside a
 * step or hook, or when events are off, nothing is recorded.
 */
export async function attach(
  data: string | Uint8Array,
  mediaType: string,
  options: AttachOptions = {}
): Promise<void> {
  const context = tryGetAttachmentContext();
  if (!context?.pickle) {
    return;
  }
  const { pickle } = context;
  await getEventEmitter().attachmentAdded({
    body: typeof data === "string" ? data : Buffer.from(data).toString("base64"),
    encoding: typeof data === "string" ? "identity" : "base64",
    mediaType,
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.fileName !== undefined ? { fileName: options.fileName } : {}),
    feature: pickle.feature,
    scenario: pickle.scenario,
    ...(pickle.rule ? { rule: pickle.rule } : {}),
    pickle,
    ...(context.step ? { step: context.step } : {}),
    ...(context.hook ? { hook: context.hook } : {}),
    ...(context.hookId ? { metadata: { hookId: context.hookId } } : {}),
  });
}
