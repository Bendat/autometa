/**
 * The mark `@autometa/suite-tree` leaves on what a `BeforeRun` or `BeforeAll` hook threw. The hook runs as part of a
 * feature, so its events do not say which hook of the author's it was, and the scenarios it was setting up fail with its
 * error. A global symbol, so the two packages agree without depending on each other.
 */
const FAILED_HOOK = Symbol.for("@autometa/suite-tree/failed-hook");

export interface FailedRunHook {
  /** `BeforeRun` or `BeforeAll`, as the author writes it. */
  readonly kind: string;
  /** The hook as a person names it, with its node: `BeforeRun "open the till" of "root"`. */
  readonly label: string;
  readonly name?: string;
  /** Where the hook is written: `file:line`, from the project root with forward slashes. */
  readonly source?: string;
}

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
