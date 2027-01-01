/**
 * The mark `@autometa/suite-tree` leaves on what a `BeforeRun` or `BeforeAll` hook threw. The hook runs as part of a
 * feature, so its events do not say which hook of the author's it was, and the scenarios it was setting up fail with its
 * error. A global symbol, so the two packages agree without depending on each other.
 */
import { HookKind } from "@autometa/events";

const FAILED_HOOK = Symbol.for("@autometa/suite-tree/failed-hook");

export interface FailedRunHook {
  /** `BeforeRun` or `BeforeAll`, as the author writes it. */
  readonly kind: string;
  readonly name?: string;
  /** Where the hook is written: `file:line`, from the project root with forward slashes. */
  readonly source?: string;
}

/** A run hook's kind, as the events name it (`BeforeAll` is `beforeAll`), when they know it. */
export function runHookKindOf(hook: FailedRunHook): HookKind | undefined {
  const kind = `${hook.kind.charAt(0).toLowerCase()}${hook.kind.slice(1)}`;
  return RUN_HOOK_KINDS.find((known) => known === kind);
}

const RUN_HOOK_KINDS: readonly HookKind[] = [HookKind.BEFORE_RUN, HookKind.AFTER_RUN, HookKind.BEFORE_ALL, HookKind.AFTER_ALL];

/** The run hook that threw `error`, when one did. */
export function failedRunHookOf(error: unknown): FailedRunHook | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return (error as { readonly [FAILED_HOOK]?: FailedRunHook })[FAILED_HOOK];
}

/** `BeforeAll hook "open the till" (src/suite.ts:7)`. */
export function describeRunHook(hook: FailedRunHook): string {
  const name = hook.name !== undefined ? ` "${hook.name}"` : "";
  const where = hook.source === undefined ? "" : ` (${hook.source})`;
  return `${hook.kind} hook${name}${where}`;
}
