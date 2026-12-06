import { equals } from "../core/expect-utils";

import { EQUALITY_TESTERS, SUBSET_TESTERS } from "../core/constants";
import { type MatcherContext, shouldFail } from "../core/context";
import { buildFailureMessage, formatDiff, formatMissingList } from "../core/messages";
import { hasLengthProperty, isIterable, isRecord } from "../core/predicates";

export function assertObjectContaining<T>(
  ctx: MatcherContext<T>,
  shape: Record<PropertyKey, unknown>
): void {
  assertSubsetMatch(ctx, "toBeObjectContaining", shape);
}

/**
 * Jest-compatible `toMatchObject`. Uses the same recursive subset comparison
 * as `toBeObjectContaining` (so the two agree on every input), but accepts
 * arrays as the expected value (each element is subset-matched, lengths must
 * agree) and reports failures under its own matcher name.
 */
export function assertToMatchObject<T>(ctx: MatcherContext<T>, expected: object): void {
  if (!isRecord(expected)) {
    ctx.fail("toMatchObject", {
      message: buildFailureMessage(
        "toMatchObject",
        "Expected value passed to toMatchObject must be an object or array",
        { actual: expected }
      ),
      actual: expected,
    });
  }
  assertSubsetMatch(ctx, "toMatchObject", expected);
}

function assertSubsetMatch<T>(
  ctx: MatcherContext<T>,
  matcher: string,
  shape: Record<PropertyKey, unknown>
): void {
  const isObject = isRecord(ctx.value);
  if (!isObject) {
    if (!ctx.negated) {
      ctx.fail(matcher, {
        message: buildFailureMessage(matcher, "Expected value to be an object", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return;
  }

  const pass = equals(ctx.value, shape, SUBSET_TESTERS);
  if (shouldFail(pass, ctx.negated)) {
    const baseMessage = ctx.negated
      ? "Expected object not to match the provided subset"
      : "Object does not match the provided subset";
    ctx.fail(matcher, {
      message: buildFailureMessage(matcher, baseMessage, {
        expected: shape,
        actual: ctx.value,
        diff: formatDiff(shape, ctx.value),
      }),
      expected: shape,
      actual: ctx.value,
    });
  }
}

export function assertArrayContaining<T>(
  ctx: MatcherContext<T>,
  expected: readonly unknown[]
): readonly unknown[] {
  if (!Array.isArray(ctx.value)) {
    if (!ctx.negated) {
      ctx.fail("toBeArrayContaining", {
        message: buildFailureMessage("toBeArrayContaining", "Expected value to be an array", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return ctx.value as unknown as readonly unknown[];
  }

  const actual = ctx.value as readonly unknown[];
  const missing = expected.filter((item) =>
    !actual.some((entry: unknown) => equals(entry, item, EQUALITY_TESTERS))
  );

    const pass = missing.length === 0;
  if (shouldFail(pass, ctx.negated)) {
    const baseMessage = ctx.negated
      ? "Expected array not to contain the provided elements"
      : "Array is missing expected elements";
    ctx.fail("toBeArrayContaining", {
      message: buildFailureMessage("toBeArrayContaining", baseMessage, {
        expected,
        actual,
        extra: [formatMissingList("Missing elements:", missing)],
        diff: formatDiff(expected, actual),
      }),
      expected,
      actual,
    });
  }

    return actual;
}

export function assertContainEqual<T>(
  ctx: MatcherContext<T>,
  expected: unknown
): readonly unknown[] {
  if (!Array.isArray(ctx.value)) {
    if (!ctx.negated) {
      ctx.fail("toContainEqual", {
        message: buildFailureMessage("toContainEqual", "Expected value to be an array", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return ctx.value as unknown as readonly unknown[];
  }

  const actual = ctx.value as readonly unknown[];
  const pass = actual.some((entry: unknown) => equals(entry, expected, EQUALITY_TESTERS));
  if (shouldFail(pass, ctx.negated)) {
    const baseMessage = ctx.negated
      ? "Expected array not to contain the provided element"
      : "Array is missing the expected element";
    ctx.fail("toContainEqual", {
      message: buildFailureMessage("toContainEqual", baseMessage, {
        expected,
        actual,
        diff: formatDiff(expected, actual),
      }),
      expected,
      actual,
    });
  }

  return actual;
}

export function assertIterableContaining<T>(
  ctx: MatcherContext<T>,
  expected: readonly unknown[]
): Iterable<unknown> {
  if (!isIterable(ctx.value)) {
    if (!ctx.negated) {
      ctx.fail("toBeIterableContaining", {
        message: buildFailureMessage("toBeIterableContaining", "Expected value to be iterable", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return ctx.value as unknown as Iterable<unknown>;
  }

  const entries = Array.from(ctx.value as Iterable<unknown>);
  const missing = expected.filter((item) =>
    !entries.some((entry) => equals(entry, item, EQUALITY_TESTERS))
  );

  const pass = missing.length === 0;
  if (shouldFail(pass, ctx.negated)) {
    const baseMessage = ctx.negated
      ? "Expected iterable not to contain the provided elements"
      : "Iterable is missing expected elements";
    ctx.fail("toBeIterableContaining", {
      message: buildFailureMessage("toBeIterableContaining", baseMessage, {
        expected,
        actual: entries,
        extra: [formatMissingList("Missing elements:", missing)],
      }),
      expected,
      actual: entries,
    });
  }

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

function checkRange(ctx: MatcherContext<unknown>, range: LengthRange): void {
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
    ctx.fail("toHaveLength", {
      message: buildFailureMessage("toHaveLength", problem, { actual: range }),
      actual: range,
    });
  }
}

export function assertHasLength<T>(ctx: MatcherContext<T>, expected: number | LengthRange): number {
  if (!hasLengthProperty(ctx.value)) {
    if (!ctx.negated) {
      ctx.fail("toHaveLength", {
        message: buildFailureMessage("toHaveLength", "Expected value to have a numeric length property", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return NaN;
  }

  const actualLength = (ctx.value as { length: number }).length;

  if (typeof expected === "object" && expected !== null) {
    checkRange(ctx as MatcherContext<unknown>, expected);
    const { min, max } = expected;
    const tooShort = min !== undefined && actualLength < min;
    const tooLong = max !== undefined && actualLength > max;
    if (shouldFail(!tooShort && !tooLong, ctx.negated)) {
      const shape = typeof ctx.value === "string" ? "characters" : "items";
      const baseMessage = ctx.negated
        ? `Expected length not to be ${describeRange(expected)}, but it is ${actualLength}`
        : tooShort
          ? `Length is ${(min as number) - actualLength} below the minimum: expected ${describeRange(expected)} ${shape}, received ${actualLength}`
          : `Length is ${actualLength - (max as number)} above the maximum: expected ${describeRange(expected)} ${shape}, received ${actualLength}`;
      ctx.fail("toHaveLength", {
        message: buildFailureMessage("toHaveLength", baseMessage, {
          expected,
          actual: actualLength,
        }),
        expected,
        actual: actualLength,
      });
    }
    return actualLength;
  }

  const pass = actualLength === expected;
  if (shouldFail(pass, ctx.negated)) {
    const baseMessage = ctx.negated
      ? `Expected length to differ from ${expected}`
      : "Length does not match expectation";
    ctx.fail("toHaveLength", {
      message: buildFailureMessage("toHaveLength", baseMessage, {
        expected,
        actual: actualLength,
        diff: formatDiff(expected, actualLength),
      }),
      expected,
      actual: actualLength,
    });
  }

  return actualLength;
}
