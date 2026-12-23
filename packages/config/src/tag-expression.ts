import * as TagExpressions from "@cucumber/tag-expressions";

type TagExpressionParser = (expression: string) => unknown;

const resolveParser = (): TagExpressionParser => {
  const namespace = TagExpressions as { readonly parse?: unknown; readonly default?: unknown };
  if (typeof namespace.parse === "function") {
    return namespace.parse as TagExpressionParser;
  }
  if (typeof namespace.default === "function") {
    return namespace.default as TagExpressionParser;
  }
  // In the CommonJS build the namespace's `default` is the package's `module.exports`, whose own `default` is the parser.
  const exported = namespace.default as { readonly default?: unknown } | undefined;
  if (typeof exported?.default === "function") {
    return exported.default as TagExpressionParser;
  }
  throw new Error("Unable to resolve @cucumber/tag-expressions parser export");
};

/**
 * The parser's own wording, without the expression it repeats: the text after `because of` and `syntax error:`, with the
 * final full stop dropped, so a message that ends `Expected operator.` becomes `Expected operator`. A plain string search,
 * not a regular expression: the text is the user's input.
 */
const reasonOf = (cause: unknown): string => {
  const text = cause instanceof Error ? cause.message : String(cause);
  const marker = "because of ";
  const at = text.indexOf(marker);
  if (at < 0) {
    return text.trim();
  }
  const rest = text.slice(at + marker.length);
  const syntax = "syntax error: ";
  return (rest.startsWith(syntax) ? rest.slice(syntax.length) : rest).replace(/\.$/u, "").trim();
};

/**
 * Why a tag expression does not parse, in the parser's words, or `undefined` when it does. The one test the config uses for
 * `test.tagFilter` and `test.exclude`, so (`@api` or `@ui`) and not `@wip` is accepted, and one with an unclosed bracket, such
 * as `(` followed by `@api` or `@ui`, is refused.
 */
export const tagExpressionProblem = (expression: string): string | undefined => {
  if (expression.trim().length === 0) {
    return `Invalid tag expression "${expression}": an expression cannot be blank. Write a tag such as "@wip", or leave the key out`;
  }
  try {
    resolveParser()(expression);
    return undefined;
  } catch (error) {
    const reason = reasonOf(error);
    // The parser throws a bare `empty stack` when an operator has no operand (`@a and`, `not`).
    const explained = /empty stack/iu.test(reason)
      ? `${reason} (an operator, and, or or not, is missing an operand)`
      : reason;
    return `Invalid tag expression "${expression}": ${explained}`;
  }
};

/**
 * The expression a run filters scenarios with: the selection and not the exclusion, each in brackets so an `or` in
 * either keeps its meaning. Without a selection it is `not (<exclusion>)`; without an exclusion it is the selection as
 * written; with neither it is `undefined`. Blank text counts as nothing.
 *
 * @example
 * composeTagExpression("@smoke", "@wip");  // "(@smoke) and not (@wip)"
 * composeTagExpression(undefined, "@wip"); // "not (@wip)"
 */
export const composeTagExpression = (
  selection: string | undefined,
  exclude: string | undefined
): string | undefined => {
  const kept = selection?.trim();
  const dropped = exclude?.trim();
  if (dropped === undefined || dropped.length === 0) {
    return kept === undefined || kept.length === 0 ? undefined : kept;
  }
  return kept === undefined || kept.length === 0 ? `not (${dropped})` : `(${kept}) and not (${dropped})`;
};

/** The tag expression `test.skipTag` is when the key is left out. */
export const DEFAULT_SKIP_TAG = "@skip";

/**
 * The expression of the scenarios a run reports as skipped without running them: `test.skipTag`, `"@skip"` when the key
 * is left out, and `undefined` when it is empty or blank, which turns the rule off.
 *
 * @example
 * resolveSkipTag(undefined); // "@skip"
 * resolveSkipTag("");        // undefined
 */
export const resolveSkipTag = (skipTag: string | undefined): string | undefined => {
  const expression = (skipTag ?? DEFAULT_SKIP_TAG).trim();
  return expression.length === 0 ? undefined : expression;
};
