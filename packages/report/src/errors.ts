import { DiagnosticError } from "@autometa/errors";

/** The run file cannot be read, or a line of it is not JSON. */
export const AM3401 = "AM3401";
/** The report's app was not found next to the package's code: a broken or partial install. */
export const AM3402 = "AM3402";
/** The project file cannot be read, or has no `nodes`. */
export const AM3403 = "AM3403";

/** A coverage file cannot be read, is not JSON, or is not a coverage document (`autometa coverage openapi` writes them). */
export const AM3404 = "AM3404";
/** A coverage file is a coverage document of a version this report does not read. */
export const AM3405 = "AM3405";
/** An accent name that is not one of the report's accents (`--accent`, or `accent:` given to `buildReport`). */
export const AM3406 = "AM3406";

/** A history file cannot be read or written, or a line of it is not a history point (`--history`). */
export const AM3407 = "AM3407";
/** A history file holds points of a version this report does not read. */
export const AM3408 = "AM3408";
/** A history option that cannot be used: a limit that is not a positive whole number, or `--append` or `--history-limit` with no `--history`. */
export const AM3409 = "AM3409";

/** A panel module cannot be read or bundled (`reporting.report.panels`, `--panel`). */
export const AM3410 = "AM3410";
/** A panel module is not one this report can run: no default export of the right shape, or an API version it does not offer. */
export const AM3411 = "AM3411";

/** Several Messages files that are not one run: another project or revision, or a scenario that two of them hold. */
export const AM3413 = "AM3413";
/** A warning: the run appended to a history file is of another environment than the newest run in it. */
export const AM3414 = "AM3414";

/** An error of the report package. Every one stops the command, with exit code 2; its one warning (AM3414) is not thrown. */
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

/** A file-system error's message with its paths in forward slashes, as every path Autometa prints is. */
export function causeText(cause: unknown): string {
  return (cause instanceof Error ? cause.message : String(cause)).replace(/\\/g, "/");
}
