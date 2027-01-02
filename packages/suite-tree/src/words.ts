/** Identifier-like words in a function's text, for finding the fixtures it names. */

/**
 * A function may list the functions it calls on behalf of the user under this key, so the words of those count as its own.
 * A package fixture that wraps a factory the user wrote (`httpClient(({ env, app }) => ...)`) sets it: the user's text is
 * where the fixtures it reads are named, and the package's wrapper is not.
 *
 * This is an internal seam for the packages of this repository (`@autometa/http/runner` and `@autometa/playwright/ui`'s
 * participants fixture use it). It is not part of the documented API; a package outside the repository that needs it is
 * a question for the maintainers.
 */
export const WRAPS = Symbol.for("@autometa/suite-tree/wraps");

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
  for (const inner of (fn as { [WRAPS]?: readonly ((...args: never[]) => unknown)[] })[WRAPS] ?? []) {
    for (const word of wordsIn(inner)) {
      words.add(word);
    }
  }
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

