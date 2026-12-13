import type { ProjectDiagnostic } from "@autometa/project";
import { findConfig } from "@autometa/project";

import { fromProjectDiagnostic, thrownDiagnostics } from "./diagnostics";

/**
 * The head every command's JSON document starts with (D-112). A command that prints a document prints
 * one for every exit code it sets itself; the first eight keys are the same, in this order, whatever the
 * command, so a reader looks at `ok`, then `diagnostics`, and only then at the command's own fields.
 */

export type DiagnosticSeverity = "error" | "warning";

/** A finding before it is numbered. */
export interface RawDiagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  /** One line. */
  readonly message: string;
  /** Where the finding is, relative to the project root with forward slashes. */
  readonly location?: { readonly file: string; readonly line?: number; readonly column?: number };
  /** The node the finding is about, for example `admin-api/contract-repair`. */
  readonly scope?: string;
  /** Structured facts: `step`, `candidates`, `detail`, `key`, `suggestion`, `reason`, and `entry` (the quarantine file's entry index, AM7001 to AM7004). */
  readonly details?: { readonly [key: string]: unknown };
}

/** One finding in a document. */
export interface Diagnostic extends RawDiagnostic {
  /** `d1`, `d2`, ... stable within one document: findings are sorted by file, line, code and message. */
  readonly id: string;
}

/** What was asked for, as typed. `paths` are relative to the project root. */
export interface DocumentSelection {
  readonly groups: readonly string[];
  readonly modules: readonly string[];
  readonly paths: readonly string[];
}

export interface CommandDocumentHead<Selection extends DocumentSelection = DocumentSelection, Item extends Diagnostic = Diagnostic> {
  /** `autometa.<command>/v1`. */
  readonly schema: string;
  /** The CLI's version. */
  readonly autometaVersion: string;
  /** `exitCode === 0`. */
  readonly ok: boolean;
  /** The code the process exits with. */
  readonly exitCode: number;
  /** The profile in effect; `null` when the project did not load. */
  readonly profile: string | null;
  /** The tag expression in effect (`-t`, the environment variables or `test.tagFilter`), or `null`. */
  readonly tags: string | null;
  readonly selection: Selection;
  /** Every error and warning, in one shape. */
  readonly diagnostics: readonly Item[];
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The order findings appear in: file, line, code, then message. */
export const compareDiagnostics = (a: RawDiagnostic, b: RawDiagnostic): number =>
  compare(a.location?.file ?? "", b.location?.file ?? "") ||
  (a.location?.line ?? 0) - (b.location?.line ?? 0) ||
  compare(a.code, b.code) ||
  compare(a.message, b.message);

/** The findings sorted by file, line, code and message, then numbered `d1`, `d2`, ... */
export const numberDiagnostics = (raw: readonly RawDiagnostic[]): Diagnostic[] =>
  [...raw].sort(compareDiagnostics).map((entry, position) => ({ id: `d${position + 1}`, ...entry }));

export interface DocumentHeadInput<Selection extends DocumentSelection = DocumentSelection, Item extends Diagnostic = Diagnostic> {
  readonly schema: string;
  readonly version: string;
  readonly exitCode: number;
  readonly profile: string | null;
  readonly tags: string | null;
  readonly selection: Selection;
  readonly diagnostics: readonly Item[];
}

/** The head, with its keys in the fixed order and `ok` set from the exit code. */
export const documentHead = <Selection extends DocumentSelection, Item extends Diagnostic = Diagnostic>(
  input: DocumentHeadInput<Selection, Item>
): CommandDocumentHead<Selection, Item> => ({
  schema: input.schema,
  autometaVersion: input.version,
  ok: input.exitCode === 0,
  exitCode: input.exitCode,
  profile: input.profile,
  tags: input.tags,
  selection: input.selection,
  diagnostics: input.diagnostics,
});

/** The findings of a thrown error, as the head's diagnostics, or `undefined` when the error is not one a command reports. */
export const stoppedDiagnostics = (
  error: unknown,
  root?: string
): { readonly diagnostics: Diagnostic[]; readonly exitCode: number } | undefined => {
  const stop = thrownDiagnostics(error);
  if (stop === undefined) {
    return undefined;
  }
  const findings = stop.diagnostics.filter((entry: ProjectDiagnostic) => entry.severity !== "info");
  return { diagnostics: numberDiagnostics(findings.map((entry) => fromProjectDiagnostic(entry, root))), exitCode: stop.exitCode };
};

/**
 * The project root a stopped command's diagnostics are relative to: the folder of the config file when it can be found
 * (from `-c`, `AUTOMETA_CONFIG` or the search up from `cwd`), even though loading it failed; the working folder when
 * there is no config to find.
 */
export const stoppedRoot = (cwd: string, configPath?: string, env?: NodeJS.ProcessEnv): string => {
  try {
    return findConfig({ cwd, ...(configPath !== undefined && configPath.trim() !== "" ? { configPath } : {}), ...(env ? { env } : {}) })?.dir ?? cwd;
  } catch {
    return cwd;
  }
};

/**
 * The document of a command that was stopped by a config, selection or load error (exit code 2 or 3): the head,
 * with the error in `diagnostics`, `profile` and `tags` null and an empty selection, and none of the command's own
 * fields. `undefined` for an error the command does not report as a document (a bug, an error of the argument parser).
 */
export const stoppedDocument = (
  schema: string,
  version: string,
  error: unknown,
  root?: string
): CommandDocumentHead | undefined => {
  const stop = stoppedDiagnostics(error, root);
  if (stop === undefined) {
    return undefined;
  }
  return documentHead({
    schema,
    version,
    exitCode: stop.exitCode,
    profile: null,
    tags: null,
    selection: { groups: [], modules: [], paths: [] },
    diagnostics: stop.diagnostics,
  });
};
