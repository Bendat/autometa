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
  throw new Error("Unable to resolve @cucumber/tag-expressions parser export");
};

/**
 * A predicate for a tag expression such as `@smoke and not @slow`. An empty expression matches
 * everything. An expression that does not parse throws the parser's error.
 */
export const createTagMatcher = (expression: string | undefined): ((tags: readonly string[]) => boolean) => {
  if (!expression || expression.trim().length === 0) {
    return () => true;
  }
  const parsed = resolveParser()(expression);
  return (tags) => parsed.evaluate(tags.map((tag) => tag.trim()));
};
