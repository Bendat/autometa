import { DiagnosticError } from "@autometa/errors";

/** The code for a `--watch` that cannot watch the project folder. See the error-code registry. */
export const AM3510 = "AM3510";

/**
 * Thrown when `autometa run --watch` cannot watch the project folder: the system's limit on watches or open files is
 * reached, or the folder is gone. Exit code 1.
 */
export class WatchError extends DiagnosticError {
  readonly code = AM3510;
  readonly exitCode = 1;

  constructor(root: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      AM3510,
      `--watch cannot watch "${root.replace(/\\/gu, "/")}": ${reason}. Raise the system's limit on file watches, or run without --watch and start each run yourself.`,
      { exitCode: 1, cause }
    );
    this.name = "WatchError";
  }
}
