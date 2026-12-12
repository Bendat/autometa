import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

import { DiagnosticError } from "@autometa/errors";

/**
 * The variable `autometa run` sets to the path of a JSON file that lists the feature files it selected,
 * as absolute paths. Playwright cannot be handed feature files (it only knows the project's spec files,
 * which import them), so the loader reads the selection and leaves every other feature out. The list
 * travels in a file because a large selection would pass the size limit of one environment variable.
 */
export const FEATURES_ENV_VAR = "AUTOMETA_FEATURES";

/** The selection file that `AUTOMETA_FEATURES` names cannot be used: it cannot be read, or it is not a list of paths. */
export const AM1020 = "AM1020";

/** A path as messages show it, with forward slashes. Written out because this module runs in Playwright's workers. */
const toPosix = (file: string): string => file.replace(/\\/gu, "/");

const forms = (file: string): string[] => {
  const absolute = resolve(file);
  try {
    return [absolute, realpathSync(absolute)];
  } catch {
    return [absolute];
  }
};

/** Selections already read, by file path: every feature import asks, and the file does not change. */
const cache = new Map<string, ReadonlySet<string>>();

/**
 * The selected feature files, or `undefined` when the run selects none (every feature the spec files
 * import runs). Each file is held under its real path as well, so a symlinked folder (`/var` and
 * `/private/var` on macOS) still matches. The file is read once per process.
 */
export function readSelection(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> | undefined {
  const path = env[FEATURES_ENV_VAR]?.trim();
  if (!path) {
    return undefined;
  }
  const cached = cache.get(path);
  if (cached) {
    return cached;
  }
  const selection = new Set(readList(path).flatMap(forms));
  cache.set(path, selection);
  return selection;
}

function readList(path: string): string[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code ?? String(error);
    throw new DiagnosticError(
      AM1020,
      `The feature selection at "${toPosix(path)}" cannot be used: the file cannot be read (${reason}). It was named by ${FEATURES_ENV_VAR}, which \`autometa run\` sets to a file it writes for the run and removes afterwards.`,
      { exitCode: 2, cause: error }
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) {
    throw new DiagnosticError(
      AM1020,
      `The feature selection at "${toPosix(path)}" cannot be used: it is not a JSON list of feature file paths. It was named by ${FEATURES_ENV_VAR}, which \`autometa run\` sets to a file it writes for the run.`,
      { exitCode: 2 }
    );
  }
  return parsed as string[];
}

/** Whether a feature file is in the selection (always, when there is none). */
export function isSelected(file: string, selection: ReadonlySet<string> | undefined): boolean {
  return selection === undefined || forms(file).some((form) => selection.has(form));
}
