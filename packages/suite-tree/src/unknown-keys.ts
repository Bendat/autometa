import { invalid } from "./errors";

/**
 * Keys that an options object or a definition does not have (D-104). An unknown key was once ignored: `{ timout: 5000 }`
 * ran the step with no limit. It is refused where it is written (AM2502), with the nearest known key.
 */

function distance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0] as number;
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j] as number;
      previous[j] = Math.min(above + 1, (previous[j - 1] as number) + 1, diagonal + (a[i - 1]?.toLowerCase() === b[j - 1]?.toLowerCase() ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length] as number;
}

/** The known key nearest to `key`, when it is a typo away: `timout` gives `timeout`, `docstring` gives `docString`. */
export function nearestKey(key: string, known: readonly string[]): string | undefined {
  let best: { readonly candidate: string; readonly score: number } | undefined;
  for (const candidate of known) {
    const score = distance(key, candidate);
    if (score <= Math.max(1, Math.floor(Math.max(key.length, candidate.length) / 3)) && (best === undefined || score < best.score)) {
      best = { candidate, score };
    }
  }
  return best?.candidate;
}

/** ` Did you mean "near"?` (with its leading space) when `key` is a typo of a known key, else the empty string. */
export function didYouMean(key: string, known: readonly string[]): string {
  const near = nearestKey(key, known);
  return near === undefined ? "" : ` Did you mean "${near}"?`;
}

/** Hints for keys that are not near any known key but have something to say: `{ table: "a step's option" }`. */
export type KeyHints = Readonly<Record<string, string>>;

/** `a`, `a and b`, `a, b and c`. */
export function list(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Refuses (AM2502) the keys of `given` that `known` does not hold, all in one message: the call, each unknown key with
 * the nearest known key or its hint, and the keys the call takes. `noun` is "option" for an options argument and "key"
 * for a definition.
 */
export function refuseUnknownKeys(
  where: string,
  noun: "option" | "key",
  given: Readonly<Record<string, unknown>>,
  known: readonly string[],
  hints: KeyHints = {}
): void {
  const unknown = Object.keys(given).filter((key) => !known.includes(key));
  if (unknown.length === 0) {
    return;
  }
  const said = unknown.map((key) => {
    const near = nearestKey(key, known);
    if (near !== undefined) {
      return `"${key}" (did you mean "${near}"?)`;
    }
    return Object.prototype.hasOwnProperty.call(hints, key) ? `"${key}" (${hints[key]})` : `"${key}"`;
  });
  const takes = known.length === 1 ? `The only ${noun} is ${known[0]}` : `The ${noun}s are ${list(known)}`;
  throw invalid(`${where}: unknown ${noun}${unknown.length === 1 ? "" : "s"} ${list(said)}. ${takes}.`);
}
