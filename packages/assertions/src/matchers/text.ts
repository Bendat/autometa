import { type MatcherContext, shouldFail } from "../core/context";
import { capped, plural, showExpected, showReceived } from "../core/describe";
import { buildFailureBody, buildFailureMessage } from "../core/messages";
import { type AssertionCheckVerdict, attempt, refuse, settle } from "../core/verdict";
import { isMatcherValue } from "./asymmetric";

/**
 * The text matchers: `toStartWith`, `toEndWith`, `toEqualIgnoringCase`,
 * `toEqualIgnoringWhitespace` and `toMatchLines`, and the format matchers `toBeJSON`,
 * `toBeUUID`, `toBeEmail` and `toBeURL`.
 *
 * A subject that is not a string fails, with or without `.not`: `not.toStartWith("a")` on
 * `undefined` would otherwise pass for the wrong reason.
 */

export type TextMatcherName =
  | "toStartWith"
  | "toEndWith"
  | "toEqualIgnoringCase"
  | "toEqualIgnoringWhitespace"
  | "toMatchLines"
  | "toBeJSON"
  | "toBeUUID"
  | "toBeEmail"
  | "toBeURL";

function stringValue(value: unknown, matcher: TextMatcherName): string {
  if (typeof value !== "string") {
    refuse(matcher, {
      message: buildFailureMessage(matcher, "Expected value to be a string", { actual: value }),
      actual: value,
    });
  }
  return value as string;
}

function requireStringArgument(matcher: TextMatcherName, name: string, argument: unknown): void {
  if (typeof argument !== "string") {
    refuse(matcher, {
      message: buildFailureMessage(matcher, `Expected ${name} to be a string`, { actual: argument }),
      actual: argument,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Text checks
// ---------------------------------------------------------------------------------------------

/** `toStartWith(prefix)`. The failure shows the characters the string does start with. */
export function checkToStartWith(actual: unknown, prefix: string): AssertionCheckVerdict {
  const value = stringValue(actual, "toStartWith");
  requireStringArgument("toStartWith", "the prefix", prefix);
  return {
    pass: value.startsWith(prefix),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected string not to start with the prefix, but it does"
          : "Expected string to start with the prefix",
        {
          expected: prefix,
          actual: value,
          extra: negated ? [] : [`It starts with ${showReceived(value.slice(0, Math.max(prefix.length, 1)))}.`],
        }
      ),
    expected: prefix,
    actual: value,
  };
}

export function assertToStartWith<T>(ctx: MatcherContext<T>, prefix: string): void {
  settle(ctx, "toStartWith", () => checkToStartWith(ctx.value, prefix));
}

/** `toEndWith(suffix)`. The failure shows the characters the string does end with. */
export function checkToEndWith(actual: unknown, suffix: string): AssertionCheckVerdict {
  const value = stringValue(actual, "toEndWith");
  requireStringArgument("toEndWith", "the suffix", suffix);
  return {
    pass: value.endsWith(suffix),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected string not to end with the suffix, but it does"
          : "Expected string to end with the suffix",
        {
          expected: suffix,
          actual: value,
          extra: negated ? [] : [`It ends with ${showReceived(value.slice(Math.max(0, value.length - Math.max(suffix.length, 1))))}.`],
        }
      ),
    expected: suffix,
    actual: value,
  };
}

export function assertToEndWith<T>(ctx: MatcherContext<T>, suffix: string): void {
  settle(ctx, "toEndWith", () => checkToEndWith(ctx.value, suffix));
}

/** `toEqualIgnoringCase(expected)`: equal once both are lower-cased. */
export function checkToEqualIgnoringCase(actual: unknown, expected: string): AssertionCheckVerdict {
  const value = stringValue(actual, "toEqualIgnoringCase");
  requireStringArgument("toEqualIgnoringCase", "the expected value", expected);
  return {
    pass: value.toLowerCase() === expected.toLowerCase(),
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected strings to differ, ignoring case, but they are equal"
          : "Expected strings to be equal, ignoring case",
        { expected, actual: value }
      ),
    expected,
    actual: value,
  };
}

export function assertToEqualIgnoringCase<T>(ctx: MatcherContext<T>, expected: string): void {
  settle(ctx, "toEqualIgnoringCase", () => checkToEqualIgnoringCase(ctx.value, expected));
}

/**
 * Every run of whitespace (spaces, tabs, line breaks) becomes one space, and the ends are
 * trimmed. `"a  b"` and `"a\n b "` are the same text; `"ab"` and `"a b"` are not.
 */
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** `toEqualIgnoringWhitespace(expected)`: equal once each run of whitespace is one space. */
export function checkToEqualIgnoringWhitespace(actual: unknown, expected: string): AssertionCheckVerdict {
  const value = stringValue(actual, "toEqualIgnoringWhitespace");
  requireStringArgument("toEqualIgnoringWhitespace", "the expected value", expected);
  const left = collapseWhitespace(value);
  const right = collapseWhitespace(expected);
  return {
    pass: left === right,
    message: (negated) =>
      buildFailureBody(
        negated
          ? "Expected strings to differ, ignoring whitespace, but they are equal"
          : "Expected strings to be equal, ignoring whitespace (each run of whitespace counts as one space)",
        {
          expected,
          actual: value,
          extra: negated
            ? []
            : [`Compared as:\n  expected: ${showExpected(right)}\n  received: ${showReceived(left)}`],
        }
      ),
    expected,
    actual: value,
  };
}

export function assertToEqualIgnoringWhitespace<T>(ctx: MatcherContext<T>, expected: string): void {
  settle(ctx, "toEqualIgnoringWhitespace", () => checkToEqualIgnoringWhitespace(ctx.value, expected));
}

// ---------------------------------------------------------------------------------------------
// toMatchLines
// ---------------------------------------------------------------------------------------------

/** One expected line: the exact text, a pattern the line must match, or a matcher value. */
export type LineExpectation = string | RegExp | { asymmetricMatch(other: unknown): boolean };

function lineMatches(expected: LineExpectation, line: string): boolean {
  if (typeof expected === "string") {
    return expected === line;
  }
  if (expected instanceof RegExp) {
    expected.lastIndex = 0;
    const matched = expected.test(line);
    expected.lastIndex = 0;
    return matched;
  }
  return expected.asymmetricMatch(line);
}

function splitLines(text: string): string[] {
  if (text === "") {
    return [];
  }
  // One trailing line break ends the last line; it does not start another.
  return text.replace(/\r?\n$/, "").split(/\r?\n/);
}

/**
 * `toMatchLines([...])`: the string has exactly these lines, in order. Each expected line is
 * the exact text, a RegExp, or a matcher value (`is.stringContaining("ok")`). One trailing line
 * break is ignored. The failure names each line that differs, by number.
 */
export function checkToMatchLines(
  actual: unknown,
  expected: readonly LineExpectation[]
): AssertionCheckVerdict {
  const value = stringValue(actual, "toMatchLines");
  const invalid = Array.isArray(expected)
    ? expected.findIndex(
        (line) => typeof line !== "string" && !(line instanceof RegExp) && !isMatcherValue(line)
      )
    : -2;
  if (invalid !== -1) {
    refuse("toMatchLines", {
      message: buildFailureMessage(
        "toMatchLines",
        invalid === -2
          ? "Expected the argument to be an array of lines"
          : `Expected line ${invalid + 1} to be a string, a RegExp or a matcher value`,
        { actual: invalid === -2 ? expected : expected[invalid] }
      ),
      actual: expected,
    });
  }

  const lines = splitLines(value);
  const count = Math.max(lines.length, expected.length);
  const differing: { readonly number: number; readonly expected?: LineExpectation; readonly received?: string }[] = [];
  for (let index = 0; index < count; index += 1) {
    const want = expected[index];
    const got = lines[index];
    if (want === undefined || got === undefined || !lineMatches(want, got)) {
      differing.push({
        number: index + 1,
        ...(want !== undefined ? { expected: want } : {}),
        ...(got !== undefined ? { received: got } : {}),
      });
    }
  }

  return {
    pass: differing.length === 0,
    message: (negated) => {
      if (negated) {
        return buildFailureBody(
          `Expected the string not to match these ${plural(expected.length, "line")}, but it does.`,
          { expected, actual: value }
        );
      }
      const { shown, more } = capped(differing);
      const details = shown.map((line) =>
        [
          `  line ${line.number}`,
          `    - expected: ${line.expected === undefined ? "(no line)" : showExpected(line.expected)}`,
          `    + received: ${line.received === undefined ? "(no line)" : showReceived(line.received)}`,
        ].join("\n")
      );
      return buildFailureBody(
        `The string does not have the expected lines: expected ${plural(expected.length, "line")}, received ${plural(lines.length, "line")}, and ${differing.length} differ${differing.length === 1 ? "s" : ""}.`,
        { extra: [[...details, ...(more ? [`  ${more}`] : [])].join("\n")] }
      );
    },
    expected,
    actual: value,
  };
}

export function assertToMatchLines<T>(
  ctx: MatcherContext<T>,
  expected: readonly LineExpectation[]
): void {
  settle(ctx, "toMatchLines", () => checkToMatchLines(ctx.value, expected));
}

// ---------------------------------------------------------------------------------------------
// Format checks
// ---------------------------------------------------------------------------------------------

/** What a format check says about a string: nothing when it fits, why not when it does not. */
type FormatProblem = string | undefined;

interface Format {
  readonly matcher: TextMatcherName;
  /** "a UUID": the thing the string should be, as a noun phrase. */
  readonly noun: string;
  /** A sample of the format, shown with the failure. */
  readonly hint: string;
  check(text: string): FormatProblem;
}

function assertFormat<T>(ctx: MatcherContext<T>, format: Format): void {
  const value = attempt(ctx, () => stringValue(ctx.value, format.matcher));
  const problem = format.check(value);
  if (!shouldFail(problem === undefined, ctx.negated)) {
    return;
  }
  ctx.fail(format.matcher, {
    message: buildFailureMessage(
      format.matcher,
      ctx.negated
        ? `Expected string not to be ${format.noun}, but it is`
        : `Expected string to be ${format.noun}`,
      {
        actual: value,
        extra: ctx.negated ? [] : [`${problem ?? ""} ${format.hint}`.trim()],
      }
    ),
    actual: value,
  });
}

/** Pure predicate: true when `text` parses as valid JSON. */
export function isValidJSON(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** `toBeJSON()`: the string parses as JSON. The failure carries the parser's own message. */
export function assertToBeJSON<T>(ctx: MatcherContext<T>): void {
  assertFormat(ctx, {
    matcher: "toBeJSON",
    noun: "valid JSON",
    hint: "",
    check(text) {
      try {
        JSON.parse(text);
        return undefined;
      } catch (error) {
        return `It does not parse: ${error instanceof Error ? error.message : String(error)}.`;
      }
    },
  });
}

// RFC 9562 UUIDs, as Zod's `uuid()` reads them: versions 1 to 8 with the RFC variant, plus the
// nil and max UUIDs.
const UUID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

/** Pure predicate: true when `text` is an RFC 9562 UUID (versions 1 to 8, nil or max). */
export function isValidUUID(text: string): boolean {
  return UUID.test(text);
}

/** `toBeUUID()`: an RFC 9562 UUID (version 1 to 8), in any letter case. */
export function assertToBeUUID<T>(ctx: MatcherContext<T>): void {
  assertFormat(ctx, {
    matcher: "toBeUUID",
    noun: "a UUID",
    hint: "A UUID is 32 hex digits in groups of 8-4-4-4-12, with a version (1 to 8) and a variant (8, 9, a or b) digit, like 123e4567-e89b-42d3-a456-426614174000.",
    check(text) {
      if (isValidUUID(text)) {
        return undefined;
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
        return "It has the UUID layout, but its version or variant digit is not valid.";
      }
      return `It has ${text.length} characters and is not laid out as 8-4-4-4-12 hex digits.`;
    },
  });
}

const EMAIL =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

/** Pure predicate: true when `text` is a valid email address. */
export function isValidEmail(text: string): boolean {
  return EMAIL.test(text);
}

/** `toBeEmail()`: `local@domain.tld`, with the characters browsers accept in an email input. */
export function assertToBeEmail<T>(ctx: MatcherContext<T>): void {
  assertFormat(ctx, {
    matcher: "toBeEmail",
    noun: "an email address",
    hint: "An email address is a local part, an @ and a domain with at least one dot, like ada@example.com.",
    check(text) {
      if (isValidEmail(text)) {
        return undefined;
      }
      const at = text.indexOf("@");
      if (at === -1) {
        return "It has no @.";
      }
      if (text.indexOf("@", at + 1) !== -1) {
        return "It has more than one @.";
      }
      if (at === 0) {
        return "Nothing comes before the @.";
      }
      if (!text.slice(at + 1).includes(".")) {
        return "The domain has no dot.";
      }
      return "It has a character that is not allowed.";
    },
  });
}

/** Pure predicate: true when `text` is an absolute URL with a host, or a `file:` URL. */
export function isValidURL(text: string): boolean {
  try {
    const url = new URL(text);
    return url.host !== "" || url.protocol === "file:";
  } catch {
    return false;
  }
}

/** `toBeURL()`: an absolute URL with a host (`https://example.com/a`), or a `file:` URL. */
export function assertToBeURL<T>(ctx: MatcherContext<T>): void {
  assertFormat(ctx, {
    matcher: "toBeURL",
    noun: "an absolute URL",
    hint: "An absolute URL has a scheme and a host, like https://example.com/path.",
    check(text) {
      let url: URL;
      try {
        url = new URL(text);
      } catch {
        return /^[a-z][a-z0-9+.-]*:/i.test(text)
          ? "It has a scheme but cannot be parsed."
          : "It has no scheme (such as https:), so it is not absolute.";
      }
      return url.host === "" && url.protocol !== "file:" ? "It has no host." : undefined;
    },
  });
}
