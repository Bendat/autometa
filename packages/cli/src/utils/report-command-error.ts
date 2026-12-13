import { formatDiagnosticError, isDiagnosticError, type DiagnosticError } from "@autometa/errors";
import type { ProjectDiagnostic } from "@autometa/project";

import { formatStopErrors } from "../steps/introspection-text";

/** The exit code of a command that stopped on an error that carries none: a bug, or an error the CLI does not know. */
const UNKNOWN_ERROR_EXIT_CODE = 1;

export interface ReportCommandErrorOptions {
  /**
   * The text of the error itself (the first block of what is printed), when a command shows it in a form
   * of its own: `steps` shows a loading error as a block that names the file. The cause's stack and the
   * `See` line still follow it. Return `undefined` to print the error as every command does.
   */
  readonly render?: (error: DiagnosticError) => string | undefined;
}

/**
 * An error that stands for findings, one of which is a diagnostic a project file threw while it loaded (D-137): printed
 * with the file it was thrown in, as `verify` and `steps` print it, since its message holds only the code and the text.
 */
const isLoadingStop = (error: DiagnosticError): boolean =>
  Array.isArray(error.diagnostics) && (error.diagnostics as readonly ProjectDiagnostic[]).some((diagnostic) => diagnostic.loading === true);

/**
 * Prints the error that stopped a command to stderr and sets the process's exit code: the one place a
 * command's error becomes text (D-115). A diagnostic is printed as the line a listed finding has (or, for
 * an error that stands for several, its message), then the stack of the cause of a load error, then one
 * `See` line for its code; the exit code is the error's own, or 1 when it has none. Anything that is not
 * a diagnostic is a bug: its stack, and exit code 1.
 *
 * This is for text output. Under `--json` a command prints the stopped document instead
 * (`stoppedDocument`, D-112), and calls this only for an error that document does not cover.
 */
export const reportCommandError = (error: unknown, options: ReportCommandErrorOptions = {}): void => {
  if (isDiagnosticError(error)) {
    const lines = formatDiagnosticError(error);
    const rendered = options.render?.(error) ?? (isLoadingStop(error) ? formatStopErrors(error.diagnostics as readonly ProjectDiagnostic[]) : undefined);
    if (rendered !== undefined) {
      lines[0] = rendered;
    }
    // The error and the stack of its cause are one message; the `See` line follows it on its own.
    const see = lines.pop();
    // eslint-disable-next-line no-console -- CLI error reporting
    console.error(lines.join("\n"));
    // eslint-disable-next-line no-console -- CLI error reporting
    console.error(see);
    const code = error.exitCode;
    process.exitCode = typeof code === "number" && Number.isInteger(code) ? code : UNKNOWN_ERROR_EXIT_CODE;
    return;
  }
  // eslint-disable-next-line no-console -- CLI error reporting
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  process.exitCode = UNKNOWN_ERROR_EXIT_CODE;
};
