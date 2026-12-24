/**
 * The tags performance mode reads (D-185.1, D-204): the one grammar both `autometa perf`'s selection and the plan's checks
 * read, so a warning cannot drift from what a load does.
 *
 * - `@perf` puts a scenario in the load.
 * - `@perf:weight=<number>` puts it in the load with that share of the mix; the number is above 0.
 * - Any other `@perf:` tag still puts it in the load (D-201, Q-185.1), but means nothing more: AM1028 says so.
 *
 * Tags are case-sensitive, so `@Perf` and `@performance` are other tags.
 */

/** The tag that puts a scenario in the load. */
export const PERF_TAG = "@perf";
/** The prefix of every other tag performance mode reads. */
export const PERF_TAG_PREFIX = "@perf:";
/** The tag that weights a scenario, before its number: `@perf:weight=3`. */
export const PERF_WEIGHT_PREFIX = "@perf:weight=";

/** What a `@perf` or `@perf:` tag says. */
export type PerfTagReading =
  | { readonly kind: "member" }
  | { readonly kind: "weight"; readonly weight: number }
  /** A tag of the grammar whose value is not one: `@perf:weight=0`, `@perf:weight=abc` (AM3604). */
  | { readonly kind: "bad-value"; readonly key: "weight"; readonly value: string }
  /** A `@perf:` tag outside the grammar (AM1028), with the tag it most likely meant. */
  | { readonly kind: "unknown"; readonly suggestion?: string };

/** The keys after `@perf:` the grammar has. */
const KEYS = ["weight"] as const;

/** Whether a tag is `@perf` or starts with `@perf:`: whether it puts a scenario in the load. */
export const isPerfTag = (tag: string): boolean => tag === PERF_TAG || tag.startsWith(PERF_TAG_PREFIX);

/** Edits from `a` to `b`, a swap of neighbours counting as one. */
const editsBetween = (a: string, b: string): number => {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const row = rows[i] as number[];
      const above = rows[i - 1] as number[];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min((above[j] as number) + 1, (row[j - 1] as number) + 1, (above[j - 1] as number) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j] as number, ((rows[i - 2] as number[])[j - 2] as number) + 1);
      }
    }
  }
  return (rows[a.length] as number[])[b.length] as number;
};

/** The key of the grammar `key` most likely misspells: within a third of its length in edits, at least 1. */
const suggestedKey = (key: string): string | undefined =>
  key.length === 0
    ? undefined
    : KEYS.find((known) => editsBetween(key.toLowerCase(), known) <= Math.max(1, Math.floor(Math.max(key.length, known.length) / 3)));

/** What a tag says to performance mode, or `undefined` for a tag that is not `@perf` or `@perf:...`. */
export function readPerfTag(tag: string): PerfTagReading | undefined {
  if (tag === PERF_TAG) {
    return { kind: "member" };
  }
  if (!tag.startsWith(PERF_TAG_PREFIX)) {
    return undefined;
  }
  if (tag.startsWith(PERF_WEIGHT_PREFIX)) {
    const value = tag.slice(PERF_WEIGHT_PREFIX.length);
    const weight = Number(value);
    return value.trim() !== "" && Number.isFinite(weight) && weight > 0
      ? { kind: "weight", weight }
      : { kind: "bad-value", key: "weight", value };
  }
  const rest = tag.slice(PERF_TAG_PREFIX.length);
  const separator = rest.indexOf("=");
  const key = separator < 0 ? rest : rest.slice(0, separator);
  const suggestion = suggestedKey(key);
  if (suggestion === undefined) {
    return { kind: "unknown" };
  }
  const value = separator < 0 ? "<number>" : rest.slice(separator + 1);
  return { kind: "unknown", suggestion: `${PERF_TAG_PREFIX}${suggestion}=${value}` };
}

/** Why a bad value is bad, as AM3604 says it at plan time and at load time. */
export const perfValueAdvice = (reading: Extract<PerfTagReading, { kind: "bad-value" }>): string =>
  reading.key === "weight" ? `a weight is a number above 0, such as ${PERF_WEIGHT_PREFIX}3` : "";

/** What AM1028 says the grammar is. */
export const PERF_GRAMMAR_TEXT = `${PERF_TAG} and ${PERF_WEIGHT_PREFIX}<number>`;
