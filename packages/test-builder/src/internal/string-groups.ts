/**
 * The brand a RegExp step carries when its capture groups are strings: a suite-tree step (D-100 1.2). Every reader of a
 * step's pattern (the plan, the test-plan builder, the executor's argument matcher) asks {@link hasStringGroups}, so they
 * agree on what the pattern means. A symbol registered with `Symbol.for`, so a copy of this package in another module
 * format sees the same mark.
 */
const STRING_GROUPS: unique symbol = Symbol.for("@autometa/test-builder/string-groups");

/**
 * @internal Not for application code: the executor and the test-plan builder share it.
 *
 * A copy of `pattern` whose capture groups are strings, with no parameter type converting them, and whose matching is the
 * RegExp's own `exec`. Cucumber's RegularExpression would convert a group with the parameter type whose pattern is the
 * group's, and it throws when two types share that pattern. A suite-tree step is not written that way (D-100 1.2). The copy
 * keeps the author's pattern: `source` and `flags` are unchanged. A `g` or `y` flag is the caller's to refuse.
 */
export function withStringGroups(pattern: RegExp): RegExp {
  const copy = new RegExp(pattern.source, pattern.flags);
  Object.defineProperty(copy, STRING_GROUPS, { value: true });
  return copy;
}

/** @internal True for a pattern made by {@link withStringGroups}. */
export const hasStringGroups = (pattern: RegExp): boolean =>
  (pattern as RegExp & { [STRING_GROUPS]?: boolean })[STRING_GROUPS] === true;
