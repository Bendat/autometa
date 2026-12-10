import type { StepExpression } from "@autometa/scopes";

import { invalid } from "./errors";

/**
 * What a step's first argument may be (D-100 1.2): the text of a Cucumber expression, a non-empty string, or a `RegExp`.
 * A RegExp is a step too; its capture groups arrive as strings (see the step's overloads in `types.ts`).
 */
export const isStepExpression = (value: unknown): value is StepExpression =>
  value instanceof RegExp || (typeof value === "string" && value.trim() !== "");

/** How a step's text reads in a message: `"a cup of {int}"` for an expression, `/^a cup of (\d+)$/i` for a RegExp. */
export const stepText = (expression: StepExpression): string => (expression instanceof RegExp ? String(expression) : `"${expression}"`);

/** A step as a message names it: `Given("a cup")`, `When(/^a cup$/)`. */
export const stepCall = (keyword: string, expression: StepExpression): string => `${keyword}(${stepText(expression)})`;

/**
 * A RegExp step cannot be global or sticky (D-100 1.2). Both keep a position between matches (`lastIndex`), so the same
 * text would match on one run and not on the next. `named` says which step, for the message.
 */
export function checkRegExpStep(named: string, pattern: RegExp): void {
  const flag = ["g", "y"].find((candidate) => pattern.flags.includes(candidate));
  if (flag !== undefined) {
    throw invalid(
      `${named}: a RegExp step cannot have the "${flag}" flag. It keeps a position between matches (lastIndex), so the same text ` +
        "would match on one run and not on the next. Remove the flag."
    );
  }
}
