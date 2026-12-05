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

interface ActiveAttachmentContext {
  readonly context: AttachmentContext;
  closed: boolean;
}

type GlobalWithAttachmentContext = typeof globalThis & {
  [ATTACHMENT_CONTEXT_KEY]?: AsyncLocalStorage<ActiveAttachmentContext>;
};

const globalTarget = globalThis as GlobalWithAttachmentContext;

// Kept on globalThis, like the world context, so a second copy of the executor shares it.
const getOrCreateStorage = (): AsyncLocalStorage<ActiveAttachmentContext> => {
  const existing = globalTarget[ATTACHMENT_CONTEXT_KEY];
  if (existing) {
    return existing;
  }
  const created = new AsyncLocalStorage<ActiveAttachmentContext>();
  globalTarget[ATTACHMENT_CONTEXT_KEY] = created;
  return created;
};

const storage = getOrCreateStorage();

/**
 * An attachment context that the executor can end. A step or hook handler that outlives its
 * timeout keeps running, and AsyncLocalStorage keeps the context in its continuation: closing the
 * scope when the step or hook ends stops a late `attach()` from adding to a step that is done.
 */
export interface AttachmentScope {
  /** Runs `run` so that attachments made inside it belong to the scope's context. */
  run<T>(run: () => T): T;
  /** Ends the scope: `attach()` inside it records nothing from now on. Safe to call twice. */
  close(): void;
}

export function createAttachmentScope(context: AttachmentContext): AttachmentScope {
  const active: ActiveAttachmentContext = { context, closed: false };
  return {
    run: (run) => storage.run(active, run),
    close: () => {
      active.closed = true;
    },
  };
}

/**
 * Runs `run` so that attachments made inside it belong to `context`. The context ends when `run`
 * returns, or when the promise it returns settles. Use {@link createAttachmentScope} to end it
 * sooner (a handler that timed out never settles from the caller's point of view).
 */
export function runWithAttachmentContext<T>(context: AttachmentContext, run: () => T): T {
  const scope = createAttachmentScope(context);
  let result: T;
  try {
    result = scope.run(run);
  } catch (error) {
    scope.close();
    throw error;
  }
  if (result !== null && typeof result === "object" && typeof (result as { then?: unknown }).then === "function") {
    void Promise.resolve(result as unknown as PromiseLike<unknown>).then(scope.close, scope.close);
  } else {
    scope.close();
  }
  return result;
}

/** The context of the step or hook that is running, or `undefined` outside one (or after it ended). */
export function tryGetAttachmentContext(): AttachmentContext | undefined {
  const active = storage.getStore();
  return active && !active.closed ? active.context : undefined;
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

const ATTACH_API_KEY = "__AUTOMETA_EXECUTOR_ATTACH_API__";

/**
 * What the executor offers to packages that must not import it (`@autometa/http`'s ledger): the
 * running step's context and `attach`. Standalone, the executor is never loaded and the key stays
 * unset, which tells those packages they are not in a run.
 */
export interface AttachApi {
  tryGetAttachmentContext: typeof tryGetAttachmentContext;
  attach: typeof attach;
}

// Published on `globalThis` like the context storage above, so a package reads it without a
// dependency on the executor and a second copy of the executor shares one answer.
(globalThis as typeof globalThis & { [ATTACH_API_KEY]?: AttachApi })[ATTACH_API_KEY] = {
  tryGetAttachmentContext,
  attach,
};
