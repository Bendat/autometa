import { INTROSPECTION_CODES, INTROSPECTION_RULES, formatDiagnostic, type ProjectDiagnostic } from "@autometa/project";

/** What the introspection text needs of a finding: a diagnostic, or a report warning. */
export interface Finding {
  readonly code: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly detail?: string | undefined;
}

/** A finding the plan could not make because a file did not finish loading (the report leaves it out). */
export interface Unchecked {
  /** The project-relative file that did not finish loading. */
  readonly file: string;
  /** How many undefined-step findings under the nodes that file feeds were left out. */
  readonly skipped: number;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

const where = (diagnostic: Finding): string =>
  diagnostic.file !== undefined ? `${diagnostic.file}${diagnostic.line !== undefined ? `:${diagnostic.line}` : ""}` : "";

/**
 * Introspection findings (AM1101 to AM1109), one block per code. The explanation is the same for every
 * file, so it appears once, with the files under it:
 *
 *     AM1102  A project file read an environment variable while Autometa was loading it (2)
 *       Read the variable in a hook or a step, where the profile is chosen.
 *         src/steps/db.steps.ts:4  BASE_URL
 */
export const introspectionBlocks = (diagnostics: readonly Finding[]): string[] => {
  const lines: string[] = [];
  for (const code of INTROSPECTION_CODES) {
    const found = diagnostics.filter((diagnostic) => diagnostic.code === code);
    const rule = INTROSPECTION_RULES[code];
    if (found.length === 0 || !rule) {
      continue;
    }
    lines.push(`${code}  ${rule.summary} (${found.length})`, `  ${rule.fix}`);
    for (const diagnostic of found) {
      const [first = "", ...rest] = (diagnostic.detail ?? "").split("\n");
      lines.push(`    ${[where(diagnostic), first].filter((part) => part.length > 0).join("  ")}`);
      for (const more of rest) {
        lines.push(`      ${more.trim()}`);
      }
    }
  }
  return lines;
};

/** The "Not checked" lines: one per file that did not finish loading. */
export const uncheckedLines = (unchecked: readonly Unchecked[]): string[] =>
  unchecked.map(
    (entry) =>
      `  ${entry.file} did not finish loading, so ${entry.skipped === 0 ? "steps that it may define are" : `${plural(entry.skipped, "undefined step")} that it may define ${entry.skipped === 1 ? "was" : "were"}`} not reported.`
  );

const LOADING = new Set<string>(INTROSPECTION_CODES);

/**
 * The text for the errors that stop a command: a loading-contract error (AM1108, AM1109) names the
 * file and shows what it threw, as the run's preflight does; any other diagnostic is one line.
 */
export const formatStopErrors = (diagnostics: readonly ProjectDiagnostic[]): string =>
  [
    ...introspectionBlocks(diagnostics.filter((diagnostic) => LOADING.has(diagnostic.code))),
    ...diagnostics.filter((diagnostic) => !LOADING.has(diagnostic.code)).map((diagnostic) => formatDiagnostic(diagnostic)),
  ].join("\n");
