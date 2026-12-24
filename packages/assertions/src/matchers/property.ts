import { equals, getPath } from "../core/expect-utils";

import { EQUALITY_TESTERS } from "../core/constants";
import { type MatcherContext } from "../core/context";
import { buildFailureBody, formatDiff } from "../core/messages";
import { type AssertionCheckVerdict, settle } from "../core/verdict";

export type PropertyPath = string | readonly (string | number)[];

function describePath(path: PropertyPath): string {
  return typeof path === "string" ? path : path.map(String).join(".");
}

/**
 * A property exists at `path` (dot / bracket string such as `"a.b[0].c"`, or an
 * array of keys). With an expected value (`rest`, so an explicit `undefined`
 * counts) the property must also deep-equal it.
 */
export function checkToHaveProperty(
  actual: unknown,
  path: PropertyPath,
  ...rest: readonly [expected?: unknown]
): AssertionCheckVerdict {
  if (actual === null || actual === undefined) {
    return {
      pass: false,
      message: () => buildFailureBody("Expected value to be non-nullish in order to read a property", { actual }),
      actual,
    };
  }

  const hasExpected = rest.length > 0;
  const expected = rest[0];
  const segments = typeof path === "string" ? path : path.map((segment) => String(segment));
  const result = getPath(actual as Record<string, unknown>, segments);
  const pathLabel = describePath(path);
  const found = Boolean(result.hasEndProp);
  const received = found ? result.value : actual;

  return {
    pass: hasExpected ? found && equals(result.value, expected, EQUALITY_TESTERS) : found,
    message: (negated) =>
      buildFailureBody(
        negated
          ? hasExpected
            ? `Expected property "${pathLabel}" not to equal the provided value`
            : `Expected property "${pathLabel}" not to exist`
          : !found
            ? `Expected property "${pathLabel}" to exist`
            : `Property "${pathLabel}" does not have the expected value`,
        {
          ...(hasExpected ? { expected } : {}),
          actual: received,
          actualLabel: found ? `Received (at "${pathLabel}")` : "Received object",
          diff: hasExpected && found && !negated ? formatDiff(expected, result.value) : undefined,
        }
      ),
    ...(hasExpected ? { expected } : {}),
    actual: received,
  };
}

export function assertToHaveProperty<T>(
  ctx: MatcherContext<T>,
  path: PropertyPath,
  hasExpected: boolean,
  expected?: unknown
): void {
  settle(ctx, "toHaveProperty", () => checkToHaveProperty(ctx.value, path, ...(hasExpected ? [expected] as const : [] as const)));
}
