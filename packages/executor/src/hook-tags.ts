import { createTagFilter, type TagFilter } from "./tag-filter";

const filterCache = new Map<string, TagFilter>();

const getFilter = (expression: string): TagFilter => {
  let filter = filterCache.get(expression);
  if (!filter) {
    filter = createTagFilter(expression, "a hook's tags option");
    filterCache.set(expression, filter);
  }
  return filter;
};

/**
 * Decides whether a hook should run for the given effective tags.
 *
 * `hook.options.tags` is an array where every entry is a Cucumber tag
 * expression (`@a`, `@a` and not `@b`, or (`@a` or `@b`) and `@c`). The hook runs when
 * ANY entry matches (OR across entries). Hooks with no tags always run.
 * Blank entries are ignored; if only blank entries remain the hook always runs. Anything with a `tags` list is a hook as far as
 * this goes, so the CLI reads a hook's model entry (`HookDef`) with the same rule when it decides what a saved file reaches.
 *
 * @throws when an entry the tags did not settle before it is not a tag expression.
 */
export function hookMatchesTags(
  hook: { readonly options: { readonly tags?: readonly string[] | undefined } },
  effectiveTags: readonly string[]
): boolean {
  const expressions = (hook.options.tags ?? []).filter(
    (entry) => typeof entry === "string" && entry.trim().length > 0
  );
  if (expressions.length === 0) {
    return true;
  }
  return expressions.some((expression) => getFilter(expression).evaluate(effectiveTags));
}
