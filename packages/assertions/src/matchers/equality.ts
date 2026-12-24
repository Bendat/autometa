import { equals } from "../core/expect-utils";

import { EQUALITY_TESTERS, STRICT_EQUALITY_TESTERS } from "../core/constants";
import { type MatcherContext } from "../core/context";
import { buildFailureBody, formatDiff } from "../core/messages";
import { type AssertionCheckVerdict, settle } from "../core/verdict";

export function checkToBe(actual: unknown, expected: unknown): AssertionCheckVerdict {
  return {
    pass: Object.is(actual, expected),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected values not to be strictly equal"
          : "Expected values to be strictly equal",
        { actual, expected, diff: formatDiff(expected, actual) }
      ),
    actual,
    expected,
  };
}

export function assertToBe<T>(ctx: MatcherContext<T>, expected: T): void {
  settle(ctx, "toBe", () => checkToBe(ctx.value, expected));
}

export function checkToEqual(actual: unknown, expected: unknown): AssertionCheckVerdict {
  return {
    pass: equals(actual, expected, EQUALITY_TESTERS),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected values not to be deeply equal"
          : "Expected values to be deeply equal",
        { actual, expected, diff: formatDiff(expected, actual) }
      ),
    actual,
    expected,
  };
}

export function assertToEqual<T>(ctx: MatcherContext<T>, expected: unknown): void {
  settle(ctx, "toEqual", () => checkToEqual(ctx.value, expected));
}

export function checkToStrictEqual(actual: unknown, expected: unknown): AssertionCheckVerdict {
  return {
    pass: equals(actual, expected, STRICT_EQUALITY_TESTERS, true),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected values not to be strictly equal (including prototypes and property definitions)"
          : "Expected values to be strictly equal (including prototypes and property definitions)",
        { actual, expected, diff: formatDiff(expected, actual) }
      ),
    actual,
    expected,
  };
}

export function assertToStrictEqual<T>(ctx: MatcherContext<T>, expected: unknown): void {
  settle(ctx, "toStrictEqual", () => checkToStrictEqual(ctx.value, expected));
}
