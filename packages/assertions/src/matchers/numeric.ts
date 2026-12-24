import type { MatcherContext } from "../core/context";
import { buildFailureBody, buildFailureMessage } from "../core/messages";
import { type AssertionCheckVerdict, refuse, settle } from "../core/verdict";

function requireFiniteNumber(value: unknown, matcher: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    refuse(matcher, {
      message: buildFailureMessage(
        matcher,
        "Expected value to be a finite number",
        { actual: value }
      ),
      actual: value,
      expected: "finite number",
    });
  }
  return value as number;
}

function requireFiniteExpected(matcher: string, expected: number, name = "expected"): void {
  if (typeof expected !== "number" || !Number.isFinite(expected)) {
    refuse(matcher, {
      message: buildFailureMessage(
        matcher,
        `Expected ${name} to be a finite number`,
        { actual: expected }
      ),
      actual: expected,
      expected: "finite number",
    });
  }
}

export function checkToBeGreaterThan(value: unknown, expected: number): AssertionCheckVerdict {
  const actual = requireFiniteNumber(value, "toBeGreaterThan");
  requireFiniteExpected("toBeGreaterThan", expected);
  return {
    pass: actual > expected,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected value not to be greater than ${expected}`
          : `Expected value to be greater than ${expected}`,
        { expected, actual }
      ),
    actual,
    expected,
  };
}

export function assertToBeGreaterThan<T>(ctx: MatcherContext<T>, expected: number): number {
  settle(ctx, "toBeGreaterThan", () => checkToBeGreaterThan(ctx.value, expected));
  return ctx.value as number;
}

export function checkToBeGreaterThanOrEqual(value: unknown, expected: number): AssertionCheckVerdict {
  const actual = requireFiniteNumber(value, "toBeGreaterThanOrEqual");
  requireFiniteExpected("toBeGreaterThanOrEqual", expected);
  return {
    pass: actual >= expected,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected value not to be greater than or equal to ${expected}`
          : `Expected value to be greater than or equal to ${expected}`,
        { expected, actual }
      ),
    actual,
    expected,
  };
}

export function assertToBeGreaterThanOrEqual<T>(ctx: MatcherContext<T>, expected: number): number {
  settle(ctx, "toBeGreaterThanOrEqual", () => checkToBeGreaterThanOrEqual(ctx.value, expected));
  return ctx.value as number;
}

export function checkToBeLessThan(value: unknown, expected: number): AssertionCheckVerdict {
  const actual = requireFiniteNumber(value, "toBeLessThan");
  requireFiniteExpected("toBeLessThan", expected);
  return {
    pass: actual < expected,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected value not to be less than ${expected}`
          : `Expected value to be less than ${expected}`,
        { expected, actual }
      ),
    actual,
    expected,
  };
}

export function assertToBeLessThan<T>(ctx: MatcherContext<T>, expected: number): number {
  settle(ctx, "toBeLessThan", () => checkToBeLessThan(ctx.value, expected));
  return ctx.value as number;
}

export function checkToBeLessThanOrEqual(value: unknown, expected: number): AssertionCheckVerdict {
  const actual = requireFiniteNumber(value, "toBeLessThanOrEqual");
  requireFiniteExpected("toBeLessThanOrEqual", expected);
  return {
    pass: actual <= expected,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected value not to be less than or equal to ${expected}`
          : `Expected value to be less than or equal to ${expected}`,
        { expected, actual }
      ),
    actual,
    expected,
  };
}

export function assertToBeLessThanOrEqual<T>(ctx: MatcherContext<T>, expected: number): number {
  settle(ctx, "toBeLessThanOrEqual", () => checkToBeLessThanOrEqual(ctx.value, expected));
  return ctx.value as number;
}

export function checkToBeCloseTo(value: unknown, expected: number, precision = 2): AssertionCheckVerdict {
  const actual = requireFiniteNumber(value, "toBeCloseTo");
  requireFiniteExpected("toBeCloseTo", expected);

  if (!Number.isInteger(precision) || precision < 0 || precision > 20) {
    refuse("toBeCloseTo", {
      message: buildFailureMessage(
        "toBeCloseTo",
        "Expected precision to be an integer between 0 and 20",
        { actual: precision }
      ),
      actual: precision,
      expected: "integer between 0 and 20",
    });
  }

  const tolerance = Math.pow(10, -precision) / 2;
  const difference = Math.abs(actual - expected);
  // Floating-point operations can produce tiny rounding errors near the boundary.
  // We allow an EPSILON-scaled slack so values that are mathematically on the
  // boundary don't fail due to representation quirks.
  const epsilon = Number.EPSILON * Math.max(1, Math.abs(actual), Math.abs(expected)) * 2;

  return {
    pass: difference <= tolerance + epsilon,
    message: (negated) =>
      buildFailureBody(
        negated
          ? `Expected value not to be close to ${expected} (precision ${precision})`
          : `Expected value to be close to ${expected} (precision ${precision})`,
        { expected, actual, extra: [`Difference: ${difference}`, `Tolerance: ${tolerance}`] }
      ),
    actual,
    expected,
  };
}

export function assertToBeCloseTo<T>(
  ctx: MatcherContext<T>,
  expected: number,
  precision = 2
): number {
  settle(ctx, "toBeCloseTo", () => checkToBeCloseTo(ctx.value, expected, precision));
  return ctx.value as number;
}
