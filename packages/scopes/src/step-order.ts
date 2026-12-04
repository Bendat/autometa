/**
 * Orders `items` by descending `rank`, keeping registration order between items of equal rank.
 *
 * `items` must already be in registration order (for example the values of a plan's
 * `stepsById` map, which preserves insertion order). Equal-rank ties are broken by each
 * item's position in that input, never by comparing ids: ids are `step-<n>` strings, so a
 * string comparison puts `step-10` before `step-9`.
 *
 * Returns a new array; the input is not modified.
 */
export function orderByRankThenRegistration<T>(
  items: readonly T[],
  rank: (item: T) => number
): T[] {
  return items
    .map((item, index) => ({ item, index, rank: rank(item) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map(({ item }) => item);
}
