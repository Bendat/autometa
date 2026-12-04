import { AutomationError } from "@autometa/errors";

/**
 * Codes from the AM1 range (config and project), as listed in the error-code registry.
 *
 * - `AM1001`: no config found, or the config named with `-c` / `AUTOMETA_CONFIG` is missing.
 * - `AM1004`: a config key Autometa does not know.
 * - `AM1006`: a relative path now resolves against the config's folder, not the working folder.
 */
export const AM1001 = "AM1001";
export const AM1004 = "AM1004";
export const AM1006 = "AM1006";

export type ProjectDiagnosticCode = typeof AM1001 | typeof AM1004 | typeof AM1006;

export type DiagnosticSeverity = "error" | "warning";

/**
 * Exit code for a config error: a usage mistake, a missing config or an unknown config key.
 * The same table gives 1 for failed scenarios and 3 for a load error.
 */
export const CONFIG_ERROR_EXIT_CODE = 2;

/** One finding about the project's config. Errors stop the command; warnings are printed. */
export interface ProjectDiagnostic {
  readonly code: ProjectDiagnosticCode;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  /** The config file the finding is about, when known. */
  readonly configPath?: string;
  /** For AM1004: the key's full path, for example `default.modules.stepScopping`. */
  readonly key?: string;
  /** For AM1004: the known key the unknown one most likely misspells. */
  readonly suggestion?: string;
}

/** `AM1004 error: ...`, the one-line form the CLI prints. */
export const formatDiagnostic = (diagnostic: ProjectDiagnostic): string =>
  `${diagnostic.code} ${diagnostic.severity}: ${diagnostic.message}`;

/**
 * Thrown when a project problem stops the command. It carries the error diagnostics and the
 * exit code (2) the CLI should use.
 */
export class ProjectError extends AutomationError {
  readonly code: ProjectDiagnosticCode;
  readonly exitCode = CONFIG_ERROR_EXIT_CODE;
  readonly diagnostics: readonly ProjectDiagnostic[];

  constructor(diagnostics: readonly ProjectDiagnostic[], options: { readonly cause?: unknown } = {}) {
    const [first] = diagnostics;
    if (!first) {
      throw new TypeError("ProjectError needs at least one diagnostic");
    }
    super(diagnostics.map(formatDiagnostic).join("\n"), options);
    this.name = "ProjectError";
    this.code = first.code;
    this.diagnostics = diagnostics;
  }

  static isProjectError(value: unknown): value is ProjectError {
    return value instanceof ProjectError;
  }
}
