/** Identifier-like words in a function's text, for finding the fixtures it names. */

// Found once per function. A fixture is read by name, so the words are what to look for.
const wordsCache = new WeakMap<object, ReadonlySet<string>>();
// Any character above ASCII counts as part of a word, so a fixture named `café` is found whole.
const isWordCharacter = (character: string): boolean =>
  (character >= "a" && character <= "z") ||
  (character >= "A" && character <= "Z") ||
  (character >= "0" && character <= "9") ||
  character === "_" ||
  character === "$" ||
  character > "\u007f";

export function wordsIn(fn: (...args: never[]) => unknown): ReadonlySet<string> {
  const known = wordsCache.get(fn);
  if (known) {
    return known;
  }
  const text = Function.prototype.toString.call(fn);
  const words = new Set<string>();
  let start = -1;
  for (let at = 0; at <= text.length; at += 1) {
    const inside = at < text.length && isWordCharacter(text.charAt(at));
    if (inside && start === -1) {
      start = at;
    } else if (!inside && start !== -1) {
      words.add(text.slice(start, at));
      start = -1;
    }
  }
  wordsCache.set(fn, words);
  return words;
}

