import { DiagnosticError } from "@autometa/errors";

/** Exit code for a step or support file that throws (or fails to compile) while loading. */
export const LOAD_ERROR_EXIT_CODE = 3;

/** The diagnostic code for a step or support file that fails to load. See the error-code registry. */
export const AM1109 = "AM1109";

/**
 * Thrown when the standalone runtime cannot load the step and support files. It carries `AM1109`
 * and exit code 3. The message names the files being loaded, because the failure can come from a
 * bundle and a thrown string has no stack to say which file it was.
 */
export class StepLoadError extends DiagnosticError {
  readonly code = AM1109;
  readonly exitCode = LOAD_ERROR_EXIT_CODE;
  readonly files: readonly string[];

  constructor(cause: unknown, files: readonly string[] = []) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const shown = files.slice(0, 5).map((file) => `"${file}"`).join(", ");
    const where =
      files.length === 0
        ? ""
        : ` while loading ${shown}${files.length > 5 ? ` and ${files.length - 5} more` : ""}`;
    super(AM1109, `A step or support file failed to load${where}: ${reason}`, { exitCode: LOAD_ERROR_EXIT_CODE, cause });
    this.name = "StepLoadError";
    this.files = files;
  }
}
