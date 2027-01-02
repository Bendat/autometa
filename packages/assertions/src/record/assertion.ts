/** Builds the record of one matcher call and hands it to the recorder. */
import { EnsureError } from "../assertion-error";
import { captureCallSite } from "../async/callsite";
import { EnsureAggregateError } from "../soft/failures";
import type { AssertionEntry } from "./entry";
import { recordMode, unrecorded } from "./modes";
import { Fold, folding, isFolding, isRecording, record, wantsPass } from "./recorder";
import { comparedLength, comparedProperty, comparedValue, diffSides, expectedText, messageText, redactText, tableCompared, watchingMasks } from "./render";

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
  /** How many tries a polled check took, when the matcher says. */
  readonly attempts?: number;
  /** The library that made the check, when the matcher handed it to one. */
  readonly delegate?: "playwright";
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
  ...(call.attempts !== undefined ? { attempts: call.attempts } : {}),
  ...(call.delegate !== undefined ? { delegate: call.delegate } : {}),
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
  if (!COMPARING.has(call.name)) {
    return undefined;
  }
  // What the matcher read, where that is one aspect of the value: the whole value is neither cheap nor wanted.
  if (call.name === "toHaveLength") {
    return comparedLength(call.subject());
  }
  return call.name === "toHaveProperty" ? comparedProperty(call.subject(), call.args[0]) : comparedValue(call.subject());
}

/** What a passing row says it expected. A table is shown by `compared` instead. */
const expectedOf = (call: MatcherCall): string | undefined =>
  !call.custom && TABLE.has(call.name) ? undefined : expectedText(call.args);

/** Builds an entry, and marks it `masked` when anything in it was. */
function marking(build: () => AssertionEntry): AssertionEntry {
  const { result, masked } = watchingMasks(build);
  return masked ? { ...result, masked: true } : result;
}

export function recordPass(call: MatcherCall, source: string | undefined, extra: Partial<AssertionEntry> = {}): void {
  if (wantsPass()) {
    writePass(call, source, extra);
  }
}

/** The row of a pass that is to be listed. */
function writePass(call: MatcherCall, source: string | undefined, extra: Partial<AssertionEntry> = {}): void {
  record(
    marking(() => {
      const values = recordMode().withheld ? undefined : { expected: expectedOf(call), compared: comparedOf(call) };
      return {
        ...headOf(call, source),
        passed: true,
        ...(values?.expected !== undefined ? { expected: values.expected } : {}),
        ...(values?.compared !== undefined ? { compared: values.compared } : {}),
        ...extra,
      };
    })
  );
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
    ...diffSides({
      ...(expected !== undefined ? { expected } : {}),
      ...(actual !== undefined || missing ? { actual } : {}),
    }),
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
  record(
    marking(() => {
      const expected = recordMode().withheld ? undefined : expectedOf(call);
      return {
        ...headOf(call, source),
        passed: false,
        ...(expected !== undefined ? { expected } : {}),
        failure: failureOf(call, error),
        ...extra,
      };
    })
  );
}

const cut = new WeakSet<Error>();

/**
 * For a failure that arrives after the caller has gone (an asynchronous matcher): the caller's line is read now, while it
 * is on the stack, and put on the failure when it comes, as a synchronous failure has it.
 */
export function cutLater(entry: (...args: never[]) => unknown): (error: unknown) => void {
  if (process.env["AUTOMETA_STACK"] === "full") {
    return () => undefined;
  }
  const caller: { stack?: string } = {};
  Error.captureStackTrace(caller, calledThrough ?? entry);
  return (error) => {
    if (isAssertionFailure(error) && !cut.has(error)) {
      cut.add(error);
      const frames = (caller.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line));
      error.stack = [`${error.name}: ${error.message}`, ...frames].join("\n");
    }
  };
}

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

/** Runs what the user's code called where nothing is recorded: only its failure's stack is cut. */
export function unwatched<R>(entry: (...args: never[]) => unknown, matcher: () => R): R {
  return cutAt(calledThrough ?? entry, matcher);
}

/**
 * Runs a matcher and records how it ended. The assertions it makes itself are its own business and are not recorded.
 * A matcher of the project's may return a promise (it is asynchronous): the record is written when that settles. A
 * built-in one gives a chain, and its verdict is already known, even when that chain can be awaited.
 */
export function recorded<R>(call: MatcherCall, entry: (...args: never[]) => unknown, matcher: () => R): R {
  const boundary = calledThrough ?? entry;
  const run = (): R => cutAt(boundary, matcher);
  if (!isRecording()) {
    return run();
  }
  let result: R;
  try {
    result = unrecorded(run);
  } catch (error) {
    recordFailureHere(call, entry, error);
    throw error;
  }
  // The call site is read only for a row that will be written, while the caller is still on the stack.
  if (!call.custom || typeof (result as { then?: unknown } | null | undefined)?.then !== "function") {
    if (wantsPass()) {
      writePass(call, callSite(entry));
    }
    return result;
  }
  // A verdict still to come is recorded after the caller has gone, so its place is read now.
  const source = callSite(entry);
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

/** {@link recordFailure} for a call that is still on the stack. */
function recordFailureHere(call: MatcherCall, entry: (...args: never[]) => unknown, error: unknown): void {
  if (isAssertionFailure(error)) {
    // A fold keeps no place for the failures it lists.
    recordFailure(call, isFolding() ? undefined : callSite(entry), error);
  }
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
  try {
    return run();
  } catch (error) {
    recordFailureHere(call, entry, error);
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
  const fold = new Fold();
  const element = (index: number, check: () => void): void => {
    fold.element(index);
    try {
      check();
    } catch (error) {
      // A failure that no matcher of the chain recorded, such as one the callback threw itself.
      if (isAssertionFailure(error) && !fold.hasFailedElement) {
        fold.add(marking(() => ({ ...headOf(call, undefined), passed: false, failure: failureOf(call, error) })));
      }
      throw error;
    }
  };
  const row = (): void => {
    const folded = fold.result(total);
    const source = isFolding() ? undefined : callSite(entry);
    record(
      marking(() => ({
        ...headOf(call, source),
        passed: folded.failed === 0,
        folded: recordMode().withheld ? { checked: folded.checked, failed: folded.failed, total } : folded,
        ...(folded.failed > 0
          ? { failure: { message: `${folded.failed} of ${folded.checked} elements checked failed` } }
          : {}),
        ...(fold.masked && !recordMode().withheld ? { masked: true as const } : {}),
      }))
    );
  };
  let result: R;
  try {
    result = folding(fold, () => run(element));
  } catch (error) {
    if (fold.checked === 0) {
      // Nothing was checked: the subject was not an array.
      recordFailureHere(call, entry, error);
    } else {
      row();
    }
    throw error;
  }
  row();
  return result;
}

/** The two sides of a {@link Check}, as they may be shown: the caller has applied its own masks to both. */
export interface CheckValues {
  readonly expected?: unknown;
  readonly actual?: unknown;
  /** Whether a mask hid something on either side: the row then says it was `masked`, and shows the masks. */
  readonly masked?: boolean;
}

/** A check made outside `ensure`, such as an HTTP status or header step: its subject and words are the caller's. */
export interface Check {
  /** The kind of check, such as `status`, `header` or `body`: the row's matcher. */
  readonly matcher: string;
  readonly label: string;
  readonly mode: "hard" | "soft";
  readonly passed: boolean;
  /** What was expected, as the row says it. Default: the expected value of `values`, as text. */
  readonly expected?: string;
  /** Said before the expected text of `values`, such as "at least ". */
  readonly expectedPrefix?: string;
  /**
   * Read only when a row is written. Declared secrets are masked in what it gives, and nothing else is: pass no value a
   * mask hides. When it throws, the row holds no value.
   */
  readonly values?: () => CheckValues;
  /** Whether the row holds no value at all, because the caller cannot say what may be shown. */
  readonly withheld?: true;
  /** A failed check's message. */
  readonly message?: string;
}

function valuesOf(values: Check["values"]): (CheckValues & { readonly withheld?: true }) | undefined {
  if (values === undefined) {
    return undefined;
  }
  try {
    return values();
  } catch {
    // Recording never takes the place of the check: a row with no value says the check ran.
    return { withheld: true };
  }
}

/** Records a {@link Check}. */
export function recordCheck(check: Check): void {
  const { matcher, label, mode, passed, message } = check;
  if (passed ? !wantsPass() : !isRecording()) {
    return;
  }
  record(
    marking(() => {
      const values = valuesOf(check.values);
      const text = values?.expected === undefined ? undefined : expectedText([values.expected]);
  const expected = check.expected ?? (text === undefined ? undefined : `${check.expectedPrefix ?? ""}${text}`);
  const compared = passed && values?.actual !== undefined ? comparedValue(values.actual) : undefined;
      return {
        matcher,
        label: redactText(label),
    mode,
    passed,
    ...(expected !== undefined ? { expected: redactText(expected) } : {}),
    ...(compared !== undefined ? { compared } : {}),
    ...(check.withheld || values?.withheld ? { withheld: true as const } : {}),
        ...(values?.masked ? { masked: true as const } : {}),
    ...(passed
      ? {}
      : {
          failure: {
            message: messageText(message ?? ""),
            // With no expected value of the caller's, the row's words for it stand in.
            ...(values?.expected === undefined && expected !== undefined ? { expected: redactText(expected) } : {}),
            ...diffSides({
              ...(values?.expected !== undefined ? { expected: values.expected } : {}),
              ...(values !== undefined && "actual" in values ? { actual: values.actual } : {}),
            }),
          },
        }),
      };
    })
  );
}
