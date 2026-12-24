import { type MatcherContext } from "../core/context";
import { buildFailureBody, buildFailureMessage } from "../core/messages";
import { type AssertionCheckVerdict, refuse, settle } from "../core/verdict";
import { isIterable } from "../core/predicates";

/**
 * `toMatch(pattern)`: RegExp test, or substring containment for string patterns.
 */
export function checkToMatch(actual: unknown, pattern: RegExp | string): AssertionCheckVerdict {
  if (typeof actual !== "string") {
    return {
      pass: false,
      message: () => buildFailureBody("Expected value to be a string", { actual }),
      actual,
    };
  }

  let pass: boolean;
  if (typeof pattern === "string") {
    pass = actual.includes(pattern);
  } else {
    // Global / sticky expressions are stateful; reset around the test.
    pattern.lastIndex = 0;
    pass = pattern.test(actual);
    pattern.lastIndex = 0;
  }

  const kind = typeof pattern === "string" ? "substring" : "pattern";
  return {
    pass,
    message: (negated) =>
      buildFailureBody(
        negated ? `Expected string not to match the ${kind}` : `Expected string to match the ${kind}`,
        { expected: pattern, actual }
      ),
    expected: pattern,
    actual,
  };
}

export function assertToMatch<T>(ctx: MatcherContext<T>, pattern: RegExp | string): void {
  settle(ctx, "toMatch", () => checkToMatch(ctx.value, pattern));
}

/** Options for `toContain`. */
export interface ContainOptions {
  /**
   * Compare strings without regard to case. Only for a string subject.
   *
   * @defaultValue `false`
   */
  readonly ignoreCase?: boolean;
}

/**
 * `toContain(item)`: substring containment for strings; strict element
 * containment (`Array.prototype.includes` semantics) for other iterables.
 * For deep element comparison use `toContainEqual`.
 */
export function checkToContain(
  value: unknown,
  item: unknown,
  options: ContainOptions = {}
): AssertionCheckVerdict {
  let pass: boolean;

  if (options.ignoreCase === true && typeof value !== "string") {
    refuse("toContain", {
      message: buildFailureMessage(
        "toContain",
        "`ignoreCase` applies to strings only: the received value is not a string",
        { actual: value }
      ),
      actual: value,
    });
  }

  if (typeof value === "string") {
    if (typeof item !== "string") {
      refuse("toContain", {
        message: buildFailureMessage(
          "toContain",
          "Expected the searched-for value to be a string when the received value is a string",
          { expected: item, actual: value }
        ),
        expected: item,
        actual: value,
      });
    }
    pass =
      options.ignoreCase === true
        ? value.toLowerCase().includes((item as string).toLowerCase())
        : value.includes(item as string);
  } else if (isIterable(value)) {
    pass = Array.from(value).includes(item);
  } else {
    return {
      pass: false,
      message: () => buildFailureBody("Expected value to be a string or iterable", { actual: value }),
      actual: value,
    };
  }

  const ignoring = options.ignoreCase === true ? ", ignoring case" : "";
  return {
    pass,
    message: (negated) =>
      buildFailureBody(
        negated ? `Expected value not to contain the item${ignoring}` : `Expected value to contain the item${ignoring}`,
        { expected: item, actual: value }
      ),
    expected: item,
    actual: value,
  };
}

export function assertToContain<T>(
  ctx: MatcherContext<T>,
  item: unknown,
  options: ContainOptions = {}
): void {
  settle(ctx, "toContain", () => checkToContain(ctx.value, item, options));
}
