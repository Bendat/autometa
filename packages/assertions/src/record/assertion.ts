/** Builds the record of one matcher call and hands it to the recorder. */
import { EnsureError } from "../assertion-error";
import { captureCallSite } from "../async/callsite";
import { EnsureAggregateError } from "../soft/failures";
import type { AssertionEntry } from "./entry";
import { recordMode, unrecorded } from "./modes";
import { Fold, folding, isRecording, record, wantsPass } from "./recorder";
import { comparedValue, diffValue, expectedText, messageText, redactText, tableCompared } from "./render";

/** The matchers whose passing record may say what they compared: the ones that compare values (`assertionChecks`). */
const COMPARING = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toBeCloseTo",
  "toBeGreaterThan",
  "toBeGreaterThanOrEqual",
  "toBeLessThan",
  "toBeLessThanOrEqual",
  "toContain",
  "toContainEqual",
  "toBeArrayContaining",
  "toBeIterableContaining",
  "toBeObjectContaining",
  "toMatchObject",
  "toHaveProperty",
  "toHaveLength",
  "toContainExactly",
  "toContainInOrder",
  "toMatch",
  "toStartWith",
  "toEndWith",
  "toEqualIgnoringCase",
  "toEqualIgnoringWhitespace",
  "toMatchLines",
  "toBeWithin",
  "toBeBefore",
  "toBeAfter",
  "toBeBetween",
  "toBeSameDay",
]);
const TABLE = new Set(["toMatchTable", "toMatchTableInAnyOrder", "toContainTableRows"]);

const WITHHELD = "Values are withheld from this record: the step's error shows the comparison.";

/** One matcher call, as its record describes it. */
export interface MatcherCall {
  /** The method, such as `toBe`. */
  readonly name: string;
  /** What it is written after on the chain: `resolves.` or `rejects.`. */
  readonly via?: "resolves" | "rejects";
  readonly negated: boolean;
  readonly label: string | undefined;
  readonly mode: AssertionEntry["mode"];
  readonly args: readonly unknown[];
  /** A matcher of the project's own decides what may be shown of its subject, so its subject is never written. */
  readonly custom: boolean;
  /** What the matcher was given. A function, for a value that is not known until the matcher has run. */
  readonly subject: () => unknown;
}

/** The function the user's code called, when it is not the method that records: the call site is the frame above it. */
let calledThrough: ((...args: never[]) => unknown) | undefined;

export function enteredFrom<R>(entry: (...args: never[]) => unknown, run: () => R): R {
  const outer = calledThrough;
  calledThrough = entry;
  try {
    return run();
  } finally {
    calledThrough = outer;
  }
}

/** `file:line` of the user's call. Read while the call is on the stack. */
export function callSite(entry: (...args: never[]) => unknown): string | undefined {
  if (recordMode().withheld || !isRecording()) {
    return undefined;
  }
  return captureCallSite(calledThrough ?? entry)?.location;
}

const isAssertionFailure = (error: unknown): error is EnsureError | EnsureAggregateError =>
  error instanceof EnsureError || error instanceof EnsureAggregateError;

const headOf = (call: MatcherCall, source: string | undefined) => ({
  matcher: [call.via, call.negated ? "not" : undefined, call.name].filter(Boolean).join("."),
  ...(call.label !== undefined ? { label: redactText(call.label) } : {}),
  mode: call.mode,
  ...(source !== undefined ? { source: redactText(source) } : {}),
  ...(recordMode().withheld ? { withheld: true as const } : {}),
});

function comparedOf(call: MatcherCall): AssertionEntry["compared"] {
  if (call.custom) {
    return undefined;
  }
  if (TABLE.has(call.name)) {
    return tableCompared(call.args[0], call.subject());
  }
  return COMPARING.has(call.name) ? comparedValue(call.subject()) : undefined;
}

/** What a passing row says it expected. A table is shown by `compared` instead. */
const expectedOf = (call: MatcherCall): string | undefined =>
  !call.custom && TABLE.has(call.name) ? undefined : expectedText(call.args);

export function recordPass(call: MatcherCall, source: string | undefined, extra: Partial<AssertionEntry> = {}): void {
  if (!wantsPass()) {
    return;
  }
  const values = recordMode().withheld ? undefined : { expected: expectedOf(call), compared: comparedOf(call) };
  record({
    ...headOf(call, source),
    passed: true,
    ...(values?.expected !== undefined ? { expected: values.expected } : {}),
    ...(values?.compared !== undefined ? { compared: values.compared } : {}),
    ...extra,
  });
}

function failureOf(call: MatcherCall, error: EnsureError | EnsureAggregateError): NonNullable<AssertionEntry["failure"]> {
  if (recordMode().withheld) {
    return { message: WITHHELD };
  }
  const failed = error as { expected?: unknown; actual?: unknown };
  const { actual } = failed;
  // `toBe` says what it expected in its message only; the diff wants it as a value.
  const expected = failed.expected === undefined && call.name === "toBe" && !call.negated ? call.args[0] : failed.expected;
  // An error leaves `actual` out when the matcher received `undefined`: the diff still has that side.
  const missing = actual === undefined && expected !== undefined && !call.custom && call.subject() === undefined;
  return {
    message: messageText(error.message),
    ...(expected !== undefined ? { expected: diffValue(expected) } : {}),
    ...(actual !== undefined || missing ? { actual: diffValue(actual) } : {}),
  };
}

export function recordFailure(
  call: MatcherCall,
  source: string | undefined,
  error: unknown,
  extra: Partial<AssertionEntry> = {}
): void {
  // Anything else (a `TypeError` in the test's own code) is not the verdict of an assertion.
  if (!isAssertionFailure(error) || !isRecording()) {
    return;
  }
  const expected = recordMode().withheld ? undefined : expectedOf(call);
  record({
    ...headOf(call, source),
    passed: false,
    ...(expected !== undefined ? { expected } : {}),
    failure: failureOf(call, error),
    ...extra,
  });
}

const cut = new WeakSet<Error>();

/**
 * `AUTOMETA_STACK=full` is for debugging Autometa itself, so nothing of the matcher is cut. The frames of recording still
 * fill the stack before the caller's line is reached, so they give way to the caller's frames, read from `boundary`.
 */
function keepMatcherFrames(error: Error, boundary: (...args: never[]) => unknown): void {
  const lines = (error.stack ?? "").split("\n");
  const recording = lines.findIndex((line) => /^\s+at (?:\S+\.)?cutAt /.test(line));
  const caller: { stack?: string } = {};
  Error.captureStackTrace(caller, boundary);
  error.stack = [
    ...lines.slice(0, recording === -1 ? lines.length : recording),
    ...(caller.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)),
  ].join("\n");
}

/**
 * Runs what the user's code called, and starts a failure's stack at that call: the frames of the matcher and of recording
 * are left out, so the caller's line is on top however short `Error.stackTraceLimit` is. The innermost cut stands, so a
 * failure inside a callback keeps the callback's line. `boundary` must still be on the stack, so this is for a failure
 * thrown before the matcher returns.
 */
function cutAt<R>(boundary: (...args: never[]) => unknown, matcher: () => R): R {
  const outer = calledThrough;
  calledThrough = undefined;
  try {
    return matcher();
  } catch (error) {
    if (isAssertionFailure(error) && !cut.has(error)) {
      cut.add(error);
      if (process.env["AUTOMETA_STACK"] === "full") {
        keepMatcherFrames(error, boundary);
      } else {
        Error.captureStackTrace(error, boundary);
      }
    }
    throw error;
  } finally {
    calledThrough = outer;
  }
}

/**
 * Runs a matcher and records how it ended. The assertions it makes itself are its own business and are not recorded.
 * `run` may return a promise (an asynchronous matcher of the project's): the record is written when that settles.
 */
export function recorded<R>(call: MatcherCall, entry: (...args: never[]) => unknown, matcher: () => R): R {
  const boundary = calledThrough ?? entry;
  const run = (): R => cutAt(boundary, matcher);
  if (!isRecording()) {
    return run();
  }
  const source = callSite(entry);
  let result: R;
  try {
    result = unrecorded(run);
  } catch (error) {
    recordFailure(call, source, error);
    throw error;
  }
  if (typeof (result as { then?: unknown } | null | undefined)?.then !== "function") {
    recordPass(call, source);
    return result;
  }
  return Promise.resolve(result as PromiseLike<unknown>).then(
    (value) => {
      recordPass(call, source);
      return value;
    },
    (error: unknown) => {
      recordFailure(call, source, error);
      throw error;
    }
  ) as R;
}

/** The same for a matcher that awaits its subject: `resolves` and `rejects`. */
export async function recordedAsync<R>(call: MatcherCall, source: string | undefined, run: () => Promise<R>): Promise<R> {
  if (!isRecording()) {
    return run();
  }
  let result: R;
  try {
    result = await unrecorded(run);
  } catch (error) {
    recordFailure(call, source, error);
    throw error;
  }
  recordPass(call, source);
  return result;
}

/** A navigation (`map`, `pluck`, `prop`) is listed only when it fails: passing, it has checked nothing of its own. */
export function recordedGuard<R>(call: MatcherCall, entry: (...args: never[]) => unknown, navigate: () => R): R {
  const boundary = calledThrough ?? entry;
  const run = (): R => cutAt(boundary, navigate);
  if (!isRecording()) {
    return run();
  }
  const source = callSite(entry);
  try {
    return run();
  } catch (error) {
    recordFailure(call, source, error);
    throw error;
  }
}

/** `each()`: the assertions on its elements become one row, which says how many elements passed. */
export function recordedEach<R>(
  call: MatcherCall,
  entry: (...args: never[]) => unknown,
  total: number,
  matcher: (element: (index: number, check: () => void) => void) => R
): R {
  const boundary = calledThrough ?? entry;
  const run = (element: (index: number, check: () => void) => void): R => cutAt(boundary, () => matcher(element));
  if (!isRecording()) {
    return run((_index, check) => check());
  }
  const source = callSite(entry);
  const fold = new Fold();
  const element = (index: number, check: () => void): void => {
    fold.element(index);
    try {
      check();
    } catch (error) {
      // A failure that no matcher of the chain recorded, such as one the callback threw itself.
      if (isAssertionFailure(error) && !fold.hasFailedElement) {
        fold.add({ ...headOf(call, undefined), passed: false, failure: failureOf(call, error) });
      }
      throw error;
    }
  };
  const row = (): void => {
    const folded = fold.result(total);
    record({
      ...headOf(call, source),
      passed: folded.failed === 0,
      folded: recordMode().withheld ? { checked: folded.checked, failed: folded.failed, total } : folded,
      ...(folded.failed > 0
        ? { failure: { message: `${folded.failed} of ${folded.checked} elements checked failed` } }
        : {}),
    });
  };
  let result: R;
  try {
    result = folding(fold, () => run(element));
  } catch (error) {
    if (fold.checked === 0) {
      // Nothing was checked: the subject was not an array.
      recordFailure(call, source, error);
    } else {
      row();
    }
    throw error;
  }
  row();
  return result;
}

/** A check made outside `ensure`, such as an HTTP status step: its subject and words are the caller's. */
export interface Check {
  readonly label: string;
  readonly mode: "hard" | "soft";
  /** What was expected, as a passing row says it. */
  readonly expected: string;
  /** Present when the check failed. Nothing here is masked beyond declared secrets, so pass no value a mask hides. */
  readonly failure?: { readonly message: string; readonly actual: unknown };
}

/** Records a {@link Check} as a `toBe` row. */
export function recordCheck({ label, mode, expected, failure }: Check): void {
  if (failure === undefined ? !wantsPass() : !isRecording()) {
    return;
  }
  record({
    matcher: "toBe",
    label: redactText(label),
    mode,
    passed: failure === undefined,
    expected: redactText(expected),
    ...(failure !== undefined
      ? {
          failure: {
            message: messageText(failure.message),
            expected: redactText(expected),
            actual: diffValue(failure.actual),
          },
        }
      : {}),
  });
}
