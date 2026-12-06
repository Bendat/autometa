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

export function buildFailureMessage(
  matcher: string,
  baseMessage: string,
  options: FailureMessageOptions = {}
): string {
  const sections: string[] = [`${MATCHER_CALL}.${matcher}(expected)`, baseMessage];

  if (Object.prototype.hasOwnProperty.call(options, "expected")) {
    sections.push(`Expected: ${printExpected(options.expected)}`);
  }

  if (Object.prototype.hasOwnProperty.call(options, "actual")) {
    const label = options.actualLabel ?? "Received";
    sections.push(`${label}: ${printReceived(options.actual)}`);
  }

  if (options.extra) {
    for (const extra of options.extra) {
      if (extra && extra.trim().length > 0) {
        sections.push(extra);
      }
    }
  }

  if (options.diff && options.diff.trim().length > 0) {
    sections.push(options.diff);
  }

  return sections.join("\n\n");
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

export function formatMissingList(title: string, values: readonly unknown[]): string {
  if (values.length === 0) {
    return "";
  }
  const items = values.map((value) => `  - ${printExpected(value)}`).join("\n");
  return `${title}\n${items}`;
}
