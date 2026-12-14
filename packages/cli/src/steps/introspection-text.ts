import { INTROSPECTION_CODES, INTROSPECTION_RULES, formatDiagnostic, type ProjectDiagnostic } from "@autometa/project";

/** What the introspection text needs of a finding: a diagnostic, or a report warning. */
export interface Finding {
  readonly code: string;
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly detail?: string | undefined;
  /** The finding's text: what a `loading` finding is printed as. */
  readonly message?: string | undefined;
  /** `error` unless it says otherwise (the preflight softens an unreachable file's finding to a warning). */
  readonly severity?: string | undefined;
  /** A diagnostic a project file threw while it loaded, under its own code (D-137). */
  readonly loading?: boolean | undefined;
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

const INTROSPECTION: ReadonlySet<string> = new Set(INTROSPECTION_CODES);

/**
 * Whether a finding is about a project file that failed to load: a loading-contract finding (AM1101 to AM1110), or a
 * diagnostic the file threw while it loaded, which keeps its own code and is marked `loading` (D-137). These print
 * together, before the other findings.
 */
export const isLoadFinding = (finding: Pick<Finding, "code" | "loading">): boolean => INTROSPECTION.has(finding.code) || finding.loading === true;

/**
 * Loading findings: one block per introspection code (AM1101 to AM1110), then a line for each diagnostic a file threw
 * while it loaded. The explanation of a code is the same for every file, so it appears once, with the files under it:
 *
 *     AM1102  A project file read an environment variable while Autometa was loading it (2)
 *       Read the variable in a hook or a step, where the profile is chosen.
 *         src/steps/db.steps.ts:4  BASE_URL
 *
 * A diagnostic a file threw reads as any coded finding does, with where it is:
 *
 *     AM4501 error: 'I place an order': unknown key "htpp" ...  (steps/orders.steps.ts:3)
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
  for (const diagnostic of diagnostics.filter((entry) => entry.loading === true)) {
    const text = formatDiagnostic({ code: diagnostic.code, severity: diagnostic.severity === "warning" ? "warning" : "error", message: diagnostic.message ?? "" });
    const at = where(diagnostic);
    lines.push(`${text.split("\n").join("\n  ")}${at.length > 0 ? `  (${at})` : ""}`);
  }
  return lines;
};

/** The "Not checked" lines: one per file that did not finish loading. */
export const uncheckedLines = (unchecked: readonly Unchecked[]): string[] =>
  unchecked.map(
    (entry) =>
      `  ${entry.file} did not finish loading, so ${entry.skipped === 0 ? "steps that it may define are" : `${plural(entry.skipped, "undefined step")} that it may define ${entry.skipped === 1 ? "was" : "were"}`} not reported.`
  );

/**
 * The text for the errors that stop a command: a loading error (AM1108, AM1109, or a diagnostic a file threw while it
 * loaded) names the file and shows what it threw, as the run's preflight does; any other diagnostic is one line.
 */
export const formatStopErrors = (diagnostics: readonly ProjectDiagnostic[]): string =>
  [
    ...introspectionBlocks(diagnostics.filter(isLoadFinding)),
    ...diagnostics.filter((diagnostic) => !isLoadFinding(diagnostic)).map((diagnostic) => formatDiagnostic(diagnostic)),
  ].join("\n");
