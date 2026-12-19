import { TagExpressionError, type TagExpressionSource } from "./tag-expression-error";
import * as TagExpressions from "@cucumber/tag-expressions";

type TagExpressionParser = (expression: string) => { evaluate(tags: readonly string[]): boolean };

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
 * A predicate for a tag expression such as `@smoke` and not `@slow`. An empty expression matches
 * everything. An expression that does not parse throws a `TagExpressionError` (AM1206) that
 * quotes the expression and names its `source`.
 */
export const createTagMatcher = (
  expression: string | undefined,
  source: TagExpressionSource = "--tags"
): ((tags: readonly string[]) => boolean) => {
  if (!expression || expression.trim().length === 0) {
    return () => true;
  }
  let parsed: { evaluate(tags: readonly string[]): boolean };
  try {
    parsed = resolveParser()(expression);
  } catch (error) {
    throw new TagExpressionError(expression, source, error);
  }
  return (tags) => parsed.evaluate(tags.map((tag) => tag.trim()));
};
