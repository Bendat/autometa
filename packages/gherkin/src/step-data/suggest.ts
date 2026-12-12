import { StepDataDefinitionError } from "./errors";

/** The edit distance between two words, ignoring case. */
function distance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0] as number;
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j] as number;
      previous[j] = Math.min(
        above + 1,
        (previous[j - 1] as number) + 1,
        diagonal + (a[i - 1]?.toLowerCase() === b[j - 1]?.toLowerCase() ? 0 : 1)
      );
      diagonal = above;
    }
  }
  return previous[b.length] as number;
}

/** The candidate closest to `word`, when it is close enough to be a typo. */
export function suggest(word: string, candidates: readonly string[]): string | undefined {
  let best: { candidate: string; score: number } | undefined;
  for (const candidate of candidates) {
    const score = distance(word, candidate);
    if (score <= Math.max(2, Math.floor(Math.max(word.length, candidate.length) / 3))) {
      if (best === undefined || score < best.score) {
        best = { candidate, score };
      }
    }
  }
  return best?.candidate;
}

/** Joins words as a list: `a`, `a and b`, `a, b and c`. */
function list(words: readonly string[]): string {
  if (words.length <= 1) {
    return words.join("");
  }
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * Refuses the keys of `given` that `known` does not hold, all in one `StepDataDefinitionError` (AM2313): the call, each
 * unknown key with the nearest known key, then the keys the call takes. `noun` is "option" for an
 * options argument and "key" for a definition.
 */
export function refuseUnknownKeys(
  where: string,
  noun: "option" | "key",
  given: object,
  known: readonly string[]
): void {
  const unknown = Object.keys(given).filter((key) => !known.includes(key));
  if (unknown.length === 0) {
    return;
  }
  const said = unknown.map((key) => {
    const near = suggest(key, known);
    return near === undefined ? `'${key}'` : `'${key}' (did you mean '${near}'?)`;
  });
  const takes =
    known.length === 1
      ? `The only ${noun} is '${known[0]}'`
      : `The ${noun}s are ${list(known.map((key) => `'${key}'`))}`;
  throw new StepDataDefinitionError(
    `${where}: unknown ${noun}${unknown.length === 1 ? "" : "s"} ${list(said)}. ${takes}.`
  );
}
