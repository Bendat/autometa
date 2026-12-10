import { realpathSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The variable `autometa run` writes the feature files it selected to, as a JSON list of absolute paths.
 * Playwright cannot be handed feature files (it only knows the project's spec files, which import
 * them), so the loader reads the selection and leaves every other feature out.
 */
export const FEATURES_ENV_VAR = "AUTOMETA_FEATURES";

const forms = (file: string): string[] => {
  const absolute = resolve(file);
  try {
    return [absolute, realpathSync(absolute)];
  } catch {
    return [absolute];
  }
};

/**
 * The selected feature files, or `undefined` when the run selects none (every feature the spec files
 * import runs). Each file is held under its real path as well, so a symlinked folder (`/var` and
 * `/private/var` on macOS) still matches.
 */
export function readSelection(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> | undefined {
  const raw = env[FEATURES_ENV_VAR]?.trim();
  if (!raw) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) {
    throw new Error(`[autometa] ${FEATURES_ENV_VAR} must be a JSON list of feature file paths; \`autometa run\` sets it.`);
  }
  return new Set((parsed as string[]).flatMap(forms));
}

/** Whether a feature file is in the selection (always, when there is none). */
export function isSelected(file: string, selection: ReadonlySet<string> | undefined): boolean {
  return selection === undefined || forms(file).some((form) => selection.has(form));
}
