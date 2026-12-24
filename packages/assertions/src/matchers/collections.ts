import { equals } from "../core/expect-utils";

import { EQUALITY_TESTERS, SUBSET_TESTERS } from "../core/constants";
import { type MatcherContext } from "../core/context";
import { buildFailureBody, buildFailureMessage, formatDiff, formatMissingList } from "../core/messages";
import { type AssertionCheckVerdict, attempt, refuse, settle } from "../core/verdict";
import { hasLengthProperty, isIterable, isRecord } from "../core/predicates";

export function checkToBeObjectContaining(
  actual: unknown,
  shape: Record<PropertyKey, unknown>
): AssertionCheckVerdict {
  return checkSubset(actual, shape);
}

/**
 * Jest-compatible `toMatchObject`. Uses the same recursive subset comparison
 * as `toBeObjectContaining` (so the two agree on every input), but accepts
 * arrays as the expected value (each element is subset-matched, lengths must
 * agree) and reports failures under its own matcher name.
 */
export function checkToMatchObject(actual: unknown, expected: object): AssertionCheckVerdict {
  if (!isRecord(expected)) {
    refuse("toMatchObject", {
      message: buildFailureMessage(
        "toMatchObject",
        "Expected value passed to toMatchObject must be an object or array",
        { actual: expected }
      ),
      actual: expected,
    });
  }
  return checkSubset(actual, expected as Record<PropertyKey, unknown>);
}

/** A subject of the wrong kind does not pass, so it fails unless the chain is negated. */
function wrongKind(problem: string, actual: unknown): AssertionCheckVerdict {
  return { pass: false, message: () => buildFailureBody(problem, { actual }), actual };
}

function checkSubset(actual: unknown, shape: Record<PropertyKey, unknown>): AssertionCheckVerdict {
  if (!isRecord(actual)) {
    return wrongKind("Expected value to be an object", actual);
  }
  return {
    pass: equals(actual, shape, SUBSET_TESTERS),
    message: (negated) =>
      buildFailureBody(
        negated ? "Expected object not to match the provided subset" : "Object does not match the provided subset",
        { expected: shape, actual, diff: formatDiff(shape, actual) }
      ),
    expected: shape,
    actual,
  };
}

export function checkToBeArrayContaining(actual: unknown, expected: readonly unknown[]): AssertionCheckVerdict {
  if (!Array.isArray(actual)) {
    return wrongKind("Expected value to be an array", actual);
  }
  const entries = actual as readonly unknown[];
  const missing = expected.filter((item) =>
    !entries.some((entry: unknown) => equals(entry, item, EQUALITY_TESTERS))
  );
  return {
    pass: missing.length === 0,
    message: (negated) =>
      buildFailureBody(
        negated ? "Expected array not to contain the provided elements" : "Array is missing expected elements",
        {
          expected,
          actual: entries,
          extra: [formatMissingList("Missing elements:", missing)],
          diff: formatDiff(expected, entries),
        }
      ),
    expected,
    actual: entries,
  };
}

export function checkToContainEqual(actual: unknown, expected: unknown): AssertionCheckVerdict {
  if (!Array.isArray(actual)) {
    return wrongKind("Expected value to be an array", actual);
  }
  const entries = actual as readonly unknown[];
  return {
    pass: entries.some((entry: unknown) => equals(entry, expected, EQUALITY_TESTERS)),
    message: (negated) =>
      buildFailureBody(
        negated ? "Expected array not to contain the provided element" : "Array is missing the expected element",
        { expected, actual: entries, diff: formatDiff(expected, entries) }
      ),
    expected,
    actual: entries,
  };
}

export function checkToBeIterableContaining(actual: unknown, expected: readonly unknown[]): AssertionCheckVerdict {
  if (!isIterable(actual)) {
    return wrongKind("Expected value to be iterable", actual);
  }
  const entries = Array.from(actual as Iterable<unknown>);
  const missing = expected.filter((item) =>
    !entries.some((entry) => equals(entry, item, EQUALITY_TESTERS))
  );
  return {
    pass: missing.length === 0,
    message: (negated) =>
      buildFailureBody(
        negated ? "Expected iterable not to contain the provided elements" : "Iterable is missing expected elements",
        { expected, actual: entries, extra: [formatMissingList("Missing elements:", missing)] }
      ),
    expected,
    actual: entries,
  };
}

export function assertObjectContaining<T>(
  ctx: MatcherContext<T>,
  shape: Record<PropertyKey, unknown>
): void {
  settle(ctx, "toBeObjectContaining", () => checkToBeObjectContaining(ctx.value, shape));
}

export function assertToMatchObject<T>(ctx: MatcherContext<T>, expected: object): void {
  settle(ctx, "toMatchObject", () => checkToMatchObject(ctx.value, expected));
}

export function assertArrayContaining<T>(
  ctx: MatcherContext<T>,
  expected: readonly unknown[]
): readonly unknown[] {
  settle(ctx, "toBeArrayContaining", () => checkToBeArrayContaining(ctx.value, expected));
  return ctx.value as unknown as readonly unknown[];
}

export function assertContainEqual<T>(
  ctx: MatcherContext<T>,
  expected: unknown
): readonly unknown[] {
  settle(ctx, "toContainEqual", () => checkToContainEqual(ctx.value, expected));
  return ctx.value as unknown as readonly unknown[];
}

export function assertIterableContaining<T>(
  ctx: MatcherContext<T>,
  expected: readonly unknown[]
): Iterable<unknown> {
  settle(ctx, "toBeIterableContaining", () => checkToBeIterableContaining(ctx.value, expected));
  return ctx.value as unknown as Iterable<unknown>;
}

/** `toHaveLength({ min, max })`: the length is at least `min` and at most `max` (both inclusive). */
export type LengthRange =
  | { readonly min: number; readonly max?: number }
  | { readonly min?: number; readonly max: number };

const isCount = (candidate: unknown): candidate is number =>
  typeof candidate === "number" && Number.isInteger(candidate) && candidate >= 0;

function describeRange({ min, max }: LengthRange): string {
  if (min !== undefined && max !== undefined) {
    return `between ${min} and ${max}`;
  }
  return min !== undefined ? `at least ${min}` : `at most ${max}`;
}

function checkRange(range: LengthRange): void {
  const { min, max } = range;
  const problem =
    min === undefined && max === undefined
      ? "Expected the range to have a `min`, a `max` or both"
      : (min !== undefined && !isCount(min)) || (max !== undefined && !isCount(max))
        ? "Expected `min` and `max` to be whole numbers that are not negative"
        : min !== undefined && max !== undefined && min > max
          ? "Expected `min` not to be greater than `max`"
          : undefined;
  if (problem) {
    refuse("toHaveLength", {
      message: buildFailureMessage("toHaveLength", problem, { actual: range }),
      actual: range,
    });
  }
}

export function checkToHaveLength(actual: unknown, expected: number | LengthRange): AssertionCheckVerdict {
  if (!hasLengthProperty(actual)) {
    return wrongKind("Expected value to have a numeric length property", actual);
  }

  const actualLength = (actual as { length: number }).length;

  if (typeof expected === "object" && expected !== null) {
    checkRange(expected);
    const { min, max } = expected;
    const tooShort = min !== undefined && actualLength < min;
    const tooLong = max !== undefined && actualLength > max;
    const shape = typeof actual === "string" ? "characters" : "items";
    return {
      pass: !tooShort && !tooLong,
      message: (negated) =>
        buildFailureBody(
          negated
            ? `Expected length not to be ${describeRange(expected)}, but it is ${actualLength}`
            : tooShort
              ? `Length is ${(min as number) - actualLength} below the minimum: expected ${describeRange(expected)} ${shape}, received ${actualLength}`
              : `Length is ${actualLength - (max as number)} above the maximum: expected ${describeRange(expected)} ${shape}, received ${actualLength}`,
          { expected, actual: actualLength }
        ),
      expected,
      actual: actualLength,
    };
  }

  return {
    pass: actualLength === expected,
    message: (negated) =>
      buildFailureBody(
        negated ? `Expected length to differ from ${expected}` : "Length does not match expectation",
        { expected, actual: actualLength, diff: formatDiff(expected, actualLength) }
      ),
    expected,
    actual: actualLength,
  };
}

export function assertHasLength<T>(ctx: MatcherContext<T>, expected: number | LengthRange): number {
  const verdict = attempt(ctx, () => checkToHaveLength(ctx.value, expected));
  settle(ctx, "toHaveLength", () => verdict);
  return hasLengthProperty(ctx.value) ? (verdict.actual as number) : NaN;
}
