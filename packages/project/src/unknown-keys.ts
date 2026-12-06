import { findUnknownConfigKeys, type ConfigDefinitionInput } from "@autometa/config";
// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as closestMatchNs from "closest-match";

const { distance } = "distance" in closestMatchNs ? closestMatchNs : (closestMatchNs as unknown as { default: typeof closestMatchNs }).default;

import { AM1004, type ProjectDiagnostic } from "./diagnostics";

export interface CheckUnknownKeysOptions {
  /**
   * Treat every unknown key as an error, not only those that look like a misspelling of a known
   * key. The CLI sets this from `--strict`.
   */
  readonly strict?: boolean | undefined;
  /** The config file the keys come from; carried on each diagnostic. */
  readonly configPath?: string | undefined;
}

/** Longest edit distance that still counts as a misspelling, whatever the key length. */
const MAX_DISTANCE = 3;

const swapsAdjacent = (a: string, b: string): boolean => {
  if (a.length !== b.length || a === b) {
    return false;
  }
  let first = -1;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      first = index;
      break;
    }
  }
  return (
    first >= 0 &&
    a[first] === b[first + 1] &&
    a[first + 1] === b[first] &&
    a.slice(first + 2) === b.slice(first + 2)
  );
};

/**
 * The known key an unknown key most likely misspells, or `undefined`. Case is ignored. A key
 * matches when it is within a third of the longer name's length in edits (at least 1, at most 3),
 * or when it swaps two neighbouring letters, which counts as two edits otherwise. The nearest
 * wins; a tie goes to the key listed first.
 */
export const suggestKey = (key: string, known: readonly string[]): string | undefined => {
  const target = key.toLowerCase();
  let best: { readonly name: string; readonly score: number } | undefined;

  for (const name of known) {
    const candidate = name.toLowerCase();
    const longest = Math.max(target.length, candidate.length);
    const limit = Math.min(MAX_DISTANCE, Math.max(1, Math.floor(longest / 3)));
    const edits = swapsAdjacent(target, candidate) ? 1 : distance(target, candidate);
    if (edits <= limit && (best === undefined || edits < best.score)) {
      best = { name, score: edits };
    }
  }
  return best?.name;
};

/**
 * AM1004 findings for a config, from the raw `defineConfig` input kept on `Config.source`.
 *
 * - An unknown key that closely matches a known key is an error with a "did you mean" hint.
 * - Any other unknown key is a warning, since it may be deliberate (a key for a newer version).
 * - With `strict`, every unknown key is an error.
 *
 * Returns the findings in the order the keys appear. A config built without `source` has none.
 */
export const checkUnknownKeys = (
  config: { readonly source?: ConfigDefinitionInput | undefined },
  options: CheckUnknownKeysOptions = {}
): readonly ProjectDiagnostic[] => {
  if (!config.source) {
    return [];
  }

  return findUnknownConfigKeys(config.source).map((unknown): ProjectDiagnostic => {
    const suggestion = suggestKey(unknown.key, unknown.known);
    const suggestionPath = suggestion
      ? unknown.parent
        ? `${unknown.parent}.${suggestion}`
        : suggestion
      : undefined;
    const severity = suggestion || options.strict ? "error" : "warning";

    const message = suggestionPath
      ? `Unknown config key "${unknown.path}". Did you mean "${suggestionPath}"?`
      : options.strict
        ? `Unknown config key "${unknown.path}" (--strict makes unknown keys errors).`
        : `Unknown config key "${unknown.path}" is ignored.`;

    return {
      code: AM1004,
      severity,
      message,
      key: unknown.path,
      ...(suggestionPath ? { suggestion: suggestionPath } : {}),
      ...(options.configPath ? { configPath: options.configPath } : {}),
    };
  });
};
