import { EnsureAggregateError, EnsureError, EventuallyError, UnawaitedAssertionError, type SoftFailure } from "@autometa/assertions";

/*
 * A failure can hold another: a poll its last one, a block the ones it gathered, any error its cause, and a matcher that
 * was given an error the failure inside it. A wrapper writes the other's words into its own, so each failure is written
 * from the inside out, however deep it is, and the wrapper keeps what it says of itself. `masked-wrapped.test.ts` fails
 * for an error class of the assertion library that has no sample there.
 */

/** How the parts of a failure are written, by what masks them. */
export interface FailureWriters {
  /** A failed matcher that holds no other failure. */
  readonly matcher: (error: EnsureError) => string;
  /** Words that are not a matcher's, with hidden values taken out. */
  readonly words: (text: string) => string;
  /** Whether words name something a mask may hide. */
  readonly names: (text: string) => boolean;
  /** A value a poll last saw, as it may be written, and whether a mask hides part of it. */
  readonly value: (value: unknown) => { readonly written: string; readonly hidden: boolean };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const headlineOf = (message: string): string => message.split("\n\n", 1)[0] ?? "";

const firstLineOf = (text: string): string => text.split("\n", 1)[0] ?? "";

const indented = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line.length > 0 ? `  ${line}` : line))
    .join("\n");

/** The failures an error holds by its own links to them. */
const linked = (error: Error): readonly unknown[] => {
  const { cause, errors } = error as { cause?: unknown; errors?: unknown };
  return [cause, ...(Array.isArray(errors) ? errors : [])].filter((held) => held !== undefined);
};

/** Whether `value` is a failed assertion, or an error that holds one. */
function isOrHoldsFailure(value: unknown, seen: Set<unknown> = new Set()): value is Error {
  if (value instanceof EnsureError || value instanceof EnsureAggregateError || value instanceof UnawaitedAssertionError) return true;
  if (!(value instanceof Error) || seen.has(value)) return false;
  seen.add(value);
  return linked(value).some((held) => isOrHoldsFailure(held, seen));
}

/**
 * The failures among the values a matcher compared, at any depth. An error is followed by those it holds: a matcher prints
 * its causes with it, whether or not its own words quote them.
 */
function comparedFailures(value: unknown, found: Error[] = [], seen: Set<unknown> = new Set()): readonly Error[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return found;
  seen.add(value);
  if (isOrHoldsFailure(value)) {
    found.push(value);
    for (const held of linked(value)) comparedFailures(held, found, seen);
    return found;
  }
  const parts = value instanceof Map || value instanceof Set ? [...value.values()] : Object.values(value);
  for (const part of parts) comparedFailures(part, found, seen);
  return found;
}

/** The words of `failure` and of everything it holds, as they may be shown. */
export function failureWords(failure: unknown, writers: FailureWriters, holders: ReadonlySet<unknown> = new Set()): string {
  if (holders.has(failure)) return "[Circular]";
  const within = new Set([...holders, failure]);
  const inner = (held: unknown): string => failureWords(held, writers, within);
  /** Whether masking changed anything of a held failure's words. */
  const changes = (held: unknown, written: string): boolean => written !== writers.words(messageOf(held));
  try {
    if (failure instanceof EventuallyError) return polled(failure, writers, inner, changes);
    if (failure instanceof EnsureAggregateError) return gathered(failure, writers, inner, changes);
    if (failure instanceof UnawaitedAssertionError) return unawaited(failure, writers, inner);
    if (failure instanceof EnsureError) return compared(failure, writers, inner, changes);
    if (!(failure instanceof Error)) return writers.words(String(failure));
    // An error of any other kind: its own words, with those of each failure it quotes written again.
    let message = failure.message;
    for (const held of linked(failure)) {
      const said = messageOf(held);
      if (said === "" || within.has(held)) continue;
      const written = inner(held);
      message = message.split(indented(said)).join(indented(written)).split(said).join(written);
    }
    return writers.words(message);
  } catch {
    // Masking never takes the place of the failure it masks.
    try {
      return writers.words(messageOf(failure));
    } catch {
      return messageOf(failure);
    }
  }
}

type Inner = (held: unknown) => string;
type Changes = (held: unknown, written: string) => boolean;

/** `ensure.eventually`: its summary of the polling, then what the last attempt came to. */
function polled(error: EventuallyError, writers: FailureWriters, inner: Inner, changes: Changes): string {
  const { lastFailure, lastError, actual } = error;
  const headline = headlineOf(error.message);
  if (lastFailure !== undefined) {
    const last = actual === undefined ? undefined : writers.value(actual);
    const written = inner(lastFailure);
    if (!changes(lastFailure, written) && last?.hidden !== true) return writers.words(error.message);
    const value = last === undefined ? [] : ["", `Last value: ${last.written}`];
    return writers.words([headline, ...value, "", "The matcher failed on it with:", indented(written)].join("\n"));
  }
  if (lastError !== undefined) {
    const written = inner(lastError);
    if (!changes(lastError, written)) return writers.words(error.message);
    const name = lastError instanceof Error ? `${lastError.name}: ` : "";
    return writers.words(`${headline}\n\nLast attempt threw: ${name}${written}`);
  }
  return writers.words(error.message);
}

/** `ensure.all`: each failure it gathered, listed as it lists them. */
function gathered(error: EnsureAggregateError, writers: FailureWriters, inner: Inner, changes: Changes): string {
  const failures = error.failures.map((failure): SoftFailure => {
    const written = inner(failure.error);
    // Anything but an assertion is listed with its name before its words.
    const message =
      failure.kind === "assertion"
        ? written
        : changes(failure.error, written) && failure.error instanceof Error
          ? `${failure.error.name}: ${written}`
          : writers.words(failure.message);
    return { ...failure, ...(failure.label !== undefined ? { label: writers.words(failure.label) } : {}), message };
  });
  return new EnsureAggregateError(failures).message;
}

/** An assertion nobody awaited: it quotes the first line of each failure, and of the step's own. */
function unawaited(error: UnawaitedAssertionError, writers: FailureWriters, inner: Inner): string {
  let message = error.message;
  for (const { failure } of error.unawaited) {
    if (failure !== undefined && writers.names(failure)) {
      message = message.split(failure).join("see the matcher's own message");
    }
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause !== undefined && messageOf(cause) !== "") {
    message = message.split(firstLineOf(messageOf(cause))).join(firstLineOf(inner(cause)));
  }
  return writers.words(message);
}

/** A failed matcher, which may have been given errors: `toThrow`, `rejects`, `resolves`, a list of errors. */
function compared(error: EnsureError, writers: FailureWriters, inner: Inner, changes: Changes): string {
  const held = [...comparedFailures(error.actual), ...comparedFailures(error.expected)].map((failure) => ({
    failure,
    written: inner(failure),
  }));
  if (!held.some(({ failure, written }) => changes(failure, written))) return writers.matcher(error);
  // The matcher wrote those errors out whole, so only the call and its verdict are kept of its own words.
  return writers.words(
    [
      headlineOf(error.message),
      "",
      "What was compared holds another failure:",
      ...held.map(({ failure, written }) => indented(`${failure.name}: ${written}`)),
    ].join("\n")
  );
}
