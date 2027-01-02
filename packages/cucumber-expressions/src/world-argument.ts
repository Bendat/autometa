/*
 * When a suite-tree parameter type's transformer is given the scenario's world. A run (`@autometa/suite-tree`) and
 * `autometa verify` (`@autometa/project`) both read the rule from here.
 */

const captureCounts = new WeakMap<readonly RegExp[], number>();

/** The capture groups a transformer is called with: the most any one of the patterns has, and one for the whole match. */
const captureCount = (patterns: readonly RegExp[]): number => {
  let count = captureCounts.get(patterns);
  if (count === undefined) {
    count = Math.max(
      1,
      // An empty alternative always matches, and the match has a place for each group of the pattern.
      ...patterns.map((pattern) => (new RegExp(`${pattern.source}|`, pattern.flags.replace(/[gy]/gu, "")).exec("")?.length ?? 1) - 1)
    );
    captureCounts.set(patterns, count);
  }
  return count;
};

/**
 * True when the transformer declares one parameter more than its patterns have capture groups. Read from the function's
 * `length`, which counts neither a rest parameter nor a parameter with a default.
 */
export const transformerTakesWorld = (transformer: { readonly length: number }, patterns: readonly RegExp[]): boolean =>
  transformer.length > captureCount(patterns);

/** What the transformer is called with: the captured groups, and `world` after them when it takes it. */
export const transformerArguments = (
  transformer: { readonly length: number },
  patterns: readonly RegExp[],
  groups: readonly unknown[],
  world: unknown
): unknown[] => {
  if (!transformerTakesWorld(transformer, patterns)) {
    return [...groups];
  }
  // An optional group that did not take part would move the world into its place.
  const present = groups.filter((group) => group !== undefined);
  const missing = Math.max(0, captureCount(patterns) - present.length);
  return [...present, ...new Array<undefined>(missing).fill(undefined), world];
};
