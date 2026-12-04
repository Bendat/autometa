import { AutomationError } from "@autometa/errors";

import { formatDiagnostic, type ProjectDiagnostic, type ProjectDiagnosticCode } from "./pure/diagnostics";

export {
  AM1001,
  AM1004,
  AM1006,
  AM1201,
  AM1202,
  AM1203,
  AM1204,
  AM1205,
  AM2108,
  formatDiagnostic,
  type DiagnosticSeverity,
  type ProjectDiagnostic,
  type ProjectDiagnosticCode,
} from "./pure/diagnostics";

/**
 * Exit code for a config error: a usage mistake, a missing config or an unknown config key.
 * The same table gives 1 for failed scenarios and 3 for a load error.
 */
export const CONFIG_ERROR_EXIT_CODE = 2;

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
