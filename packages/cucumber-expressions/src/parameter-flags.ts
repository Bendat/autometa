import { DiagnosticError, isDiagnosticError, sharedState } from "@autometa/errors";
import type { CucumberExpression, ParameterType } from "@cucumber/cucumber-expressions";

/*
 * Cucumber joins the parameter types' pattern *texts* into one RegExp for the whole expression, so a pattern's own flags
 * are lost. `u` is the one flag that is kept: the joined RegExp is built with it. `d` changes no match. Any other flag
 * would apply to the whole step or to none of it: Cucumber refuses `g`, `i`, `m` and `y`, and ignores the rest.
 * Autometa 1.0.0 ignored `s` and `v` with it, so in 1.x they are ignored with a warning (AM2541); 2.0 refuses them.
 */

/** A symbol registered with `Symbol.for`, so a copy of this package in another module format sees the same record. */
const PATTERNS: unique symbol = Symbol.for("@autometa/cucumber-expressions/patterns");

type PatternAware = { [PATTERNS]?: readonly RegExp[] };

const patternsOf = (type: ParameterType<unknown>): readonly RegExp[] | undefined => (type as PatternAware)[PATTERNS];

const isUnicode = (type: ParameterType<unknown>): boolean =>
  patternsOf(type)?.some((pattern) => pattern.flags.includes("u")) ?? false;

/** An unescaped `\p{`, `\P{` or `\u{`: without `u` it is literal text, with `u` it names a property or a code point. */
const UNICODE_ONLY_ESCAPE = /(?<!\\)(?:\\\\)*\\[pPu]\{/u;

/** The code of a parameter type pattern that a step expression cannot use. */
export const PARAMETER_PATTERN_CODE = "AM2542";

/** A parameter type whose pattern a step expression cannot use: its flags, or how it reads beside a `u` type. */
export class ParameterPatternError extends DiagnosticError {
  constructor(detail: string, options: { readonly cause?: unknown } = {}) {
    super(PARAMETER_PATTERN_CODE, detail, { ...options, exitCode: 3 });
    this.name = "ParameterPatternError";
  }
}

/** True for a {@link ParameterPatternError}, from this copy of the package or another. */
export const isParameterPatternError = (error: unknown): error is ParameterPatternError =>
  isDiagnosticError(error) && error.code === PARAMETER_PATTERN_CODE;

/** The flags Cucumber itself refuses in a parameter type's pattern. */
const REFUSED = /[gimy]/u;
/** The flags that are ignored, with a warning, until 2.0. */
const IGNORED = /[sv]/u;

const flagOf = (patterns: readonly unknown[], wanted: RegExp) => {
  for (const pattern of patterns) {
    const flag = pattern instanceof RegExp ? wanted.exec(pattern.flags)?.[0] : undefined;
    if (flag !== undefined) {
      return { pattern: String(pattern), flag };
    }
  }
  return undefined;
};

/** Why a parameter type's pattern cannot be used for its flags, or `undefined` when it can. */
export function parameterFlagProblem(name: string, patterns: readonly unknown[]): string | undefined {
  const found = flagOf(patterns, REFUSED);
  return found
    ? `parameter type "${name}": the regexp ${found.pattern} has the flag "${found.flag}", which cannot be applied to ` +
        `one parameter of a step expression. Write the pattern so that it needs no flag other than "u".`
    : undefined;
}

/** The code of the warning for a flag that is ignored. */
export const IGNORED_FLAG_CODE = "AM2541";

/** Shared by the copies of this package in one process, so they warn once between them (D-114). */
const warnedFlags = sharedState<Set<string>>("@autometa/cucumber-expressions/warned-flags", 1, "@autometa/cucumber-expressions");

/** Warns, once per type and pattern in a process, that a flag of the pattern is ignored. */
export function warnIgnoredFlags(name: string, patterns: readonly unknown[]) {
  const found = flagOf(patterns, IGNORED);
  if (!found) {
    return;
  }
  const warned = warnedFlags.getOrCreate(() => new Set());
  // The suite tree registers another node's type under `name@1`: it is the same type, already warned about.
  const key = `${name.replace(/@\d+$/u, "")} ${found.pattern}`;
  if (warned.has(key)) {
    return;
  }
  warned.add(key);
  process.emitWarning(
    `${IGNORED_FLAG_CODE}: parameter type "${name}": the regexp ${found.pattern} has the flag "${found.flag}", which is ` +
      `ignored in a step expression and will be refused in 2.0. Remove the flag.`,
    { type: "AutometaParameterTypeWarning", code: IGNORED_FLAG_CODE }
  );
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

/**
 * The texts of the type's patterns that were written without `u`, each judged by its own flags: a type may give it to
 * one alternative only. A type built without {@link rememberPatterns} has no flags to read, so all of its texts count.
 */
const sourcesWithoutUnicode = (type: ParameterType<unknown>): readonly string[] =>
  patternsOf(type)
    ?.filter((pattern) => !pattern.flags.includes("u"))
    .map((pattern) => pattern.source) ?? type.regexpStrings;

const problemUnderUnicode = (type: ParameterType<unknown>): string | undefined => {
  const sources = sourcesWithoutUnicode(type);
  if (sources.some((source) => !compilesWithUnicode(source))) {
    return "is not valid with the u flag";
  }
  if (sources.some((source) => UNICODE_ONLY_ESCAPE.test(source))) {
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
