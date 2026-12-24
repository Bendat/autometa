import type { CucumberExpression, ParameterType } from "@cucumber/cucumber-expressions";

/*
 * Cucumber joins the parameter types' pattern *texts* into one RegExp for the whole expression, so a pattern's own flags
 * are lost. `u` is the one flag that is kept: the joined RegExp is built with it. `d` changes no match. Any other flag
 * would apply to the whole step or to none of it, so it is refused.
 */

/** A symbol registered with `Symbol.for`, so a copy of this package in another module format sees the same record. */
const PATTERNS: unique symbol = Symbol.for("@autometa/cucumber-expressions/patterns");

type PatternAware = { [PATTERNS]?: readonly RegExp[] };

const patternsOf = (type: ParameterType<unknown>): readonly RegExp[] | undefined => (type as PatternAware)[PATTERNS];

const isUnicode = (type: ParameterType<unknown>): boolean =>
  patternsOf(type)?.some((pattern) => pattern.flags.includes("u")) ?? false;

/** An unescaped `\p{`, `\P{` or `\u{`: without `u` it is literal text, with `u` it names a property or a code point. */
const UNICODE_ONLY_ESCAPE = /(?<!\\)(?:\\\\)*\\[pPu]\{/u;

/** A step expression whose parameter types cannot be joined into one RegExp. */
export class ParameterPatternError extends Error {
  override readonly name = "ParameterPatternError";
}

/** True for a {@link ParameterPatternError}, from this copy of the package or another. */
export const isParameterPatternError = (error: unknown): boolean =>
  error instanceof Error && error.name === "ParameterPatternError";

/** Why the flags of a parameter type's pattern cannot be honoured, or `undefined` when they can. */
export function parameterFlagProblem(name: string, patterns: readonly unknown[]): string | undefined {
  for (const pattern of patterns) {
    if (!(pattern instanceof RegExp)) {
      continue;
    }
    const flag = pattern.flags.replace(/[du]/gu, "")[0];
    if (flag !== undefined) {
      return (
        `parameter type "${name}": the regexp ${String(pattern)} has the flag "${flag}", which cannot be applied to one ` +
        `parameter of a step expression. Only "u" (and "d") may be set; write the pattern so that it needs no other flag.`
      );
    }
  }
  return undefined;
}

/** Records the patterns a parameter type was built from, whose flags Cucumber does not keep. */
export function rememberPatterns(type: ParameterType<unknown>, patterns: readonly RegExp[]) {
  (type as PatternAware)[PATTERNS] = [...patterns];
}

const compilesWithUnicode = (source: string): boolean => {
  try {
    new RegExp(source, "u");
    return true;
  } catch {
    return false;
  }
};

const problemUnderUnicode = (type: ParameterType<unknown>): string | undefined => {
  if (isUnicode(type)) {
    return undefined;
  }
  if (type.regexpStrings.some((source) => !compilesWithUnicode(source))) {
    return "is not valid with the u flag";
  }
  if (type.regexpStrings.some((source) => UNICODE_ONLY_ESCAPE.test(source))) {
    return "would change its meaning with the u flag (add the u flag to it, or remove the escape)";
  }
  return undefined;
};

/**
 * The RegExp of a whole expression, with `u` when one of its parameter types has it, and `source` itself otherwise.
 * Throws {@link ParameterPatternError} when another of its types cannot be read with `u`.
 */
export function joinedPattern(
  source: string,
  types: readonly ParameterType<unknown>[],
  expression: CucumberExpression["source"]
): string | RegExp {
  const unicode = types.find(isUnicode);
  if (!unicode) {
    return source;
  }
  for (const type of types) {
    const problem = problemUnderUnicode(type);
    if (problem) {
      throw new ParameterPatternError(
        `Step expression "${expression}" is matched with the u flag, which {${unicode.name}} needs, and the pattern of ` +
          `parameter type "${type.name}" ${problem}.`
      );
    }
  }
  return new RegExp(source, "u");
}
