import { AsyncLocalStorage } from "node:async_hooks";

import { sharedState } from "@autometa/errors";
import type { HookDescriptor } from "@autometa/events";
import { getEventEmitter } from "@autometa/events";
import type { SimplePickle, SimplePickleStep } from "@autometa/gherkin";

/**
 * What an attachment made right now belongs to: the scenario's pickle, and the step or hook
 * that is running. The executor installs it around each step handler and hook handler.
 */
export interface AttachmentContext {
  readonly pickle?: SimplePickle;
  /**
   * Which attempt of the scenario made the context: one opaque object for every step and hook of an attempt, and a new one
   * for each attempt (a retry, a repetition) of the same pickle. Compare it by identity and never read into it. A package
   * that keeps something per scenario run (the HTTP ledger) keys it on this, so that an attempt starts empty and does not
   * see the attempt before it. Absent for a context that was made outside an attempt.
   */
  readonly attempt?: object;
  readonly step?: SimplePickleStep;
  readonly hook?: HookDescriptor;
  readonly hookId?: string;
  /** Says whether what the context belongs to is still current. After it is not, `attach()` records nothing. */
  readonly live?: () => boolean;
}

interface ActiveAttachmentContext {
  readonly context: AttachmentContext;
  closed: boolean;
  /** Attachments made on the scope's behalf that no caller awaits (the captured console's). See {@link AttachmentScope.settled}. */
  readonly pending: Promise<unknown>[];
}

// Shared state (D-114), like the world context, so a second copy of the executor shares it. Version 2: a scope has a
// `pending` list (the captured console's attachments, D-134), which a copy of version 1 does not make and cannot use, so a
// copy of the other version fails with AM1021 at load instead of throwing on a missing list in a step.
const storage = sharedState<AsyncLocalStorage<ActiveAttachmentContext>>("@autometa/executor/attachment-context", 2, "@autometa/executor").getOrCreate(
  () => new AsyncLocalStorage<ActiveAttachmentContext>()
);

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
  /**
   * Resolves once every attachment made on the scope's behalf without a caller to await it has reached the listeners (the
   * captured console's, D-134 item 5). The step or hook awaits it before its `completed` event, so a listener sees a step's
   * entries before the step ends. It never rejects, and it can be called after {@link close}.
   */
  settled(): Promise<void>;
}

export function createAttachmentScope(context: AttachmentContext): AttachmentScope {
  const active: ActiveAttachmentContext = { context, closed: false, pending: [] };
  return {
    run: (run) => storage.run(active, run),
    close: () => {
      active.closed = true;
    },
    settled: async () => {
      // An entry made while the others are delivered (a listener that logs) joins the list: wait until it is empty.
      while (active.pending.length > 0) {
        // eslint-disable-next-line no-await-in-loop
        await Promise.allSettled(active.pending.splice(0));
      }
    },
  };
}

/**
 * Makes the step or hook that is running wait for `pending` before it ends. For an attachment that its maker cannot
 * await, such as the console's (`console.log` returns at once). Outside a step or hook it does nothing. A failure of
 * `pending` is not the step's: it is dropped.
 */
export function trackAttachment(pending: Promise<unknown>): void {
  storage.getStore()?.pending.push(pending.catch(() => undefined));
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
  return active && !active.closed && active.context.live?.() !== false ? active.context : undefined;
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

/**
 * What the executor offers to packages that must not import it (`@autometa/http`'s ledger): the
 * running step's context and `attach`. Standalone, the executor is never loaded and the state stays
 * unset, which tells those packages they are not in a run.
 */
export interface AttachApi {
  tryGetAttachmentContext: typeof tryGetAttachmentContext;
  attach: typeof attach;
}

// Published as shared state like the context storage above, so a package reads it without a dependency on the executor
// (`@autometa/http` reads it by name) and a second copy of the executor shares one answer.
sharedState<AttachApi>("@autometa/executor/attach-api", 1, "@autometa/executor").set({
  tryGetAttachmentContext,
  attach,
});
