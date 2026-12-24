// What a tear-down that failed was, kept beside the error it raises, so that a load can say which fixture or hook failed
// and count it (PF15). The error keeps its message and what it is. The property's key is a global symbol, so an error one
// copy of this package raised is read by another.

/** One thing that failed as a scope ended, and what it said. A scenario's fixtures fail their scenario, so are not here. */
export type TeardownOrigin = (
  | { readonly kind: "fixture"; readonly name: string; readonly scope: "run" | "worker" | "vu" | "feature" }
  /** `run`: an `AfterRun` hook, or what else failed as the run's scope ended: it happens once, however many processes. */
  | { readonly kind: "hook"; readonly name: string; readonly run?: true }
) & {
  readonly error: string;
  /** The id of the virtual user whose scope it was, when it was one's (see `runAsVirtualUser`). */
  readonly virtualUser?: string;
};

const ORIGINS = Symbol.for("@autometa/suite-tree/teardown-failures");

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What `error` itself carries, if anything. */
export const originsOn = (error: unknown): readonly TeardownOrigin[] | undefined =>
  typeof error === "object" && error !== null ? (error as { [ORIGINS]?: readonly TeardownOrigin[] })[ORIGINS] : undefined;

/** `error`, carrying what failed. What cannot carry it (a thrown string, a frozen error) is made the cause of one that can. */
export const withTeardownOrigins = (error: unknown, origins: readonly TeardownOrigin[]): unknown => {
  let carrier: object;
  if (typeof error === "object" && error !== null && Object.isExtensible(error)) {
    carrier = error;
  } else {
    carrier = new Error(messageOf(error));
    Object.defineProperty(carrier, "cause", { configurable: true, enumerable: false, writable: true, value: error });
  }
  Object.defineProperty(carrier, ORIGINS, { configurable: true, enumerable: false, writable: true, value: origins });
  return carrier;
};

/**
 * What failed, as `error` carries it. An error that several were combined into is taken apart when any of them carries
 * something; one that says nothing is the hook `hook`'s.
 */
export function teardownFailuresOf(error: unknown, hook: string): readonly TeardownOrigin[] {
  const carried = originsOn(error);
  if (carried !== undefined) {
    return carried;
  }
  const { cause } = (error ?? {}) as { cause?: unknown };
  if (Array.isArray(cause) && cause.some((part) => originsOn(part) !== undefined)) {
    return cause.flatMap((part) => teardownFailuresOf(part, hook));
  }
  return [{ kind: "hook", name: hook, error: messageOf(error) }];
}
