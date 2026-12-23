import { type MatcherContext, shouldFail } from "../core/context";
import { buildFailureMessage } from "../core/messages";
import { isIterable } from "../core/predicates";

/**
 * `toMatch(pattern)`: RegExp test, or substring containment for string patterns.
 */
export function assertToMatch<T>(ctx: MatcherContext<T>, pattern: RegExp | string): void {
  if (typeof ctx.value !== "string") {
    if (!ctx.negated) {
      ctx.fail("toMatch", {
        message: buildFailureMessage("toMatch", "Expected value to be a string", {
          actual: ctx.value,
        }),
        actual: ctx.value,
      });
    }
    return;
  }

  let pass: boolean;
  if (typeof pattern === "string") {
    pass = ctx.value.includes(pattern);
  } else {
    // Global / sticky expressions are stateful; reset around the test.
    pattern.lastIndex = 0;
    pass = pattern.test(ctx.value);
    pattern.lastIndex = 0;
  }

  if (shouldFail(pass, ctx.negated)) {
    const kind = typeof pattern === "string" ? "substring" : "pattern";
    const baseMessage = ctx.negated
      ? `Expected string not to match the ${kind}`
      : `Expected string to match the ${kind}`;
    ctx.fail("toMatch", {
      message: buildFailureMessage("toMatch", baseMessage, {
        expected: pattern,
        actual: ctx.value,
      }),
      expected: pattern,
      actual: ctx.value,
    });
  }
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
export function assertToContain<T>(
  ctx: MatcherContext<T>,
  item: unknown,
  options: ContainOptions = {}
): void {
  const value: unknown = ctx.value;
  let pass: boolean;

  if (options.ignoreCase === true && typeof value !== "string") {
    ctx.fail("toContain", {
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
      ctx.fail("toContain", {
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
    if (!ctx.negated) {
      ctx.fail("toContain", {
        message: buildFailureMessage("toContain", "Expected value to be a string or iterable", {
          actual: value,
        }),
        actual: value,
      });
    }
    return;
  }

  if (shouldFail(pass, ctx.negated)) {
    const ignoring = options.ignoreCase === true ? ", ignoring case" : "";
    const baseMessage = ctx.negated
      ? `Expected value not to contain the item${ignoring}`
      : `Expected value to contain the item${ignoring}`;
    ctx.fail("toContain", {
      message: buildFailureMessage("toContain", baseMessage, {
        expected: item,
        actual: value,
      }),
      expected: item,
      actual: value,
    });
  }
}
