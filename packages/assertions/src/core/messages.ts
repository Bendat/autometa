// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as jestDiffNs from "jest-diff";

const { diff } = "diff" in jestDiffNs ? jestDiffNs : (jestDiffNs as unknown as { default: typeof jestDiffNs }).default;
import * as matcherUtilsNs from "jest-matcher-utils";

const { printExpected, printReceived, replaceMatchedToAsymmetricMatcher } = "printExpected" in matcherUtilsNs ? matcherUtilsNs : (matcherUtilsNs as unknown as { default: typeof matcherUtilsNs }).default;

import { isMatcherValue } from "../matchers/asymmetric";
import { MATCHER_CALL } from "./constants";

export interface FailureMessageOptions {
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly diff?: string | undefined;
  readonly extra?: readonly (string | undefined)[];
  readonly actualLabel?: string;
}

/**
 * The failure message of a matcher, in one layout: the matcher call and the verdict on their own lines, then
 * one blank line, then `Expected:` and `Received:` (one line each), then any extra sections and the diff, each
 * after a blank line. Each thing is said once: the diff is only added for a structured value (see `formatDiff`),
 * since two single-line scalars are already said completely by their `Expected:` and `Received:` lines.
 */
export function buildFailureMessage(
  matcher: string,
  baseMessage: string,
  options: FailureMessageOptions = {}
): string {
  return `${MATCHER_CALL}.${matcher}(expected)\n${buildFailureBody(baseMessage, options)}`;
}

/** A failure message without its matcher call line: what a check's `message` answers. */
export function buildFailureBody(baseMessage: string, options: FailureMessageOptions = {}): string {
  const values: string[] = [];
  if (Object.prototype.hasOwnProperty.call(options, "expected")) {
    values.push(`Expected: ${printExpected(options.expected)}`);
  }

  if (Object.prototype.hasOwnProperty.call(options, "actual")) {
    const label = options.actualLabel ?? "Received";
    values.push(`${label}: ${printReceived(options.actual)}`);
  }

  const blocks: string[] = [];
  if (values.length > 0) {
    blocks.push(values.join("\n"));
  }

  if (options.extra) {
    for (const extra of options.extra) {
      if (extra && extra.trim().length > 0) {
        blocks.push(extra);
      }
    }
  }

  if (options.diff && options.diff.trim().length > 0) {
    blocks.push(options.diff);
  }

  return [baseMessage, ...blocks].join("\n\n");
}

/**
 * True when `value` is, or contains at any depth, a matcher value (`is.any(...)`
 * and friends). Walks plain objects, arrays, Maps and Sets, and tolerates cycles.
 */
export function containsMatcherValue(value: unknown, seen: Set<object> = new Set()): boolean {
  if (isMatcherValue(value)) {
    return true;
  }
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (value instanceof Map) {
    for (const [key, entry] of value) {
      if (containsMatcherValue(key, seen) || containsMatcherValue(entry, seen)) {
        return true;
      }
    }
    return false;
  }
  if (value instanceof Set || Array.isArray(value)) {
    for (const entry of value as Iterable<unknown>) {
      if (containsMatcherValue(entry, seen)) {
        return true;
      }
    }
    return false;
  }
  return Object.values(value).some((entry) => containsMatcherValue(entry, seen));
}

export function formatDiff(expected: unknown, actual: unknown): string | undefined {
  // A diff adds something for a structured value, or one that prints on several lines. Two single-line
  // scalars are said completely by their `Expected:` and `Received:` lines, so no diff is made for them.
  if (!printsOnSeveralLines(expected) && !printsOnSeveralLines(actual)) {
    return undefined;
  }
  // Like Jest, show only the real differences: wherever a matcher value in
  // `expected` accepted the received value, mirror it into the received side so
  // the two print identically and drop out of the diff.
  let left = expected;
  let right = actual;
  if (containsMatcherValue(expected)) {
    const replaced = replaceMatchedToAsymmetricMatcher(expected, actual, [], []);
    left = replaced.replacedExpected;
    right = replaced.replacedReceived;
  }
  const difference = diff(left, right, { expand: false });
  return difference && difference.trim().length > 0 ? difference : undefined;
}

function printsOnSeveralLines(value: unknown): boolean {
  // The printer writes an object or an array on one line, but its keys are what a diff shows, so a
  // structured value is worth a diff whether or not it fits on one line.
  return printExpected(value).includes("\n") || (typeof value === "object" && value !== null && !(value instanceof Date));
}

export function formatMissingList(title: string, values: readonly unknown[]): string {
  if (values.length === 0) {
    return "";
  }
  const items = values.map((value) => `  - ${printExpected(value)}`).join("\n");
  return `${title}\n${items}`;
}
