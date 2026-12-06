import { equals, getPath } from "../core/expect-utils";

import { EQUALITY_TESTERS } from "../core/constants";
import { type MatcherContext, shouldFail } from "../core/context";
import { buildFailureMessage, formatDiff } from "../core/messages";

export type PropertyPath = string | readonly (string | number)[];

function describePath(path: PropertyPath): string {
  return typeof path === "string" ? path : path.map(String).join(".");
}

/**
 * Asserts that a property exists at `path` (dot / bracket string such as
 * `"a.b[0].c"`, or an array of keys). When `hasExpected` is true the property
 * value must also deep-equal `expected` (an explicit `undefined` counts).
 */
export function assertToHaveProperty<T>(
  ctx: MatcherContext<T>,
  path: PropertyPath,
  hasExpected: boolean,
  expected?: unknown
): void {
  if (ctx.value === null || ctx.value === undefined) {
    if (!ctx.negated) {
      ctx.fail("toHaveProperty", {
        message: buildFailureMessage(
          "toHaveProperty",
          "Expected value to be non-nullish in order to read a property",
          { actual: ctx.value }
        ),
        actual: ctx.value,
      });
    }
    return;
  }

  const segments = typeof path === "string" ? path : path.map((segment) => String(segment));
  const result = getPath(ctx.value as Record<string, unknown>, segments);
  const pathLabel = describePath(path);
  const found = Boolean(result.hasEndProp);

  const pass = hasExpected ? found && equals(result.value, expected, EQUALITY_TESTERS) : found;

  if (shouldFail(pass, ctx.negated)) {
    let baseMessage: string;
    if (ctx.negated) {
      baseMessage = hasExpected
        ? `Expected property "${pathLabel}" not to equal the provided value`
        : `Expected property "${pathLabel}" not to exist`;
    } else if (!found) {
      baseMessage = `Expected property "${pathLabel}" to exist`;
    } else {
      baseMessage = `Property "${pathLabel}" does not have the expected value`;
    }

    const actual = found ? result.value : ctx.value;
    ctx.fail("toHaveProperty", {
      message: buildFailureMessage("toHaveProperty", baseMessage, {
        ...(hasExpected ? { expected } : {}),
        actual,
        actualLabel: found ? `Received (at "${pathLabel}")` : "Received object",
        diff: hasExpected && found && !ctx.negated ? formatDiff(expected, result.value) : undefined,
      }),
      ...(hasExpected ? { expected } : {}),
      actual,
    });
  }
}
