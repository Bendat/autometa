import { DiagnosticError } from "@autometa/errors";

/** The run file cannot be read, or a line of it is not JSON. */
export const AM3401 = "AM3401";
/** The report's app was not found next to the package's code: a broken or partial install. */
export const AM3402 = "AM3402";
/** The project file cannot be read, or has no `nodes`. */
export const AM3403 = "AM3403";

/** A diagnostic of the report package. Every one stops the command, with exit code 2. */
export class ReportError extends DiagnosticError {
  constructor(code: string, detail: string, cause?: unknown) {
    super(
      code,
      detail,
      cause === undefined ? { exitCode: 2 } : { exitCode: 2, cause }
    );
    this.name = "ReportError";
  }
}
