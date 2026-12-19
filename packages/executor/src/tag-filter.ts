import { composeTagExpression } from "@autometa/config";
import { TagExpressionError, describeTagExpressionSource, type TagExpressionSource } from "@autometa/project/pure";
import * as TagExpressions from "@cucumber/tag-expressions";

export interface TagFilter {
  evaluate(tags: readonly string[]): boolean;
}

const ALWAYS_TRUE: TagFilter = {
  evaluate: () => true,
};

type TagExpressionParser = (expression: string) => { evaluate(tags: readonly string[]): boolean };

const resolveParser = (): TagExpressionParser => {
  const namespace = TagExpressions as {
    readonly parse?: unknown;
    readonly default?: unknown;
  };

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

const parseExpression = resolveParser();

/**
 * Builds a filter from a tag expression. An expression that does not parse throws a
 * `TagExpressionError` (AM1206) that quotes the expression and names its source. Without a
 * `source` the source is worked out from the environment (`AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`)
 * or taken to be `test.tagFilter` in the config.
 */
export const createTagFilter = (
  expression: string | undefined,
  source?: TagExpressionSource
): TagFilter => {
  if (!expression || expression.trim().length === 0) {
    return ALWAYS_TRUE;
  }

  let parsed: ReturnType<TagExpressionParser>;
  try {
    parsed = parseExpression(expression);
  } catch (error) {
    throw new TagExpressionError(expression, source ?? describeTagExpressionSource(expression), error);
  }
  return {
    evaluate(tags: readonly string[]) {
      return parsed.evaluate(tags.map((tag) => tag.trim()));
    },
  };
};

/**
 * The filter a run applies: `test.tagFilter` (replaced by `--tags` or a variable before it gets here) and not
 * `test.exclude`, in one expression. Each part is parsed on its own first, so an expression that does not parse is
 * AM1206 naming where that one came from, never the combined text.
 */
export const createConfiguredTagFilter = (
  test: { readonly tagFilter?: string | undefined; readonly exclude?: string | undefined } | undefined
): TagFilter => {
  createTagFilter(test?.tagFilter);
  createTagFilter(test?.exclude, "test.exclude in the config");
  return createTagFilter(composeTagExpression(test?.tagFilter, test?.exclude));
};
