import { DiagnosticError } from "@autometa/errors";
import { ProjectError, loadingDiagnostic, thrownDiagnosticOf } from "@autometa/project";

/** Exit code for a step or support file that throws (or fails to compile) while loading. */
export const LOAD_ERROR_EXIT_CODE = 3;

/** The diagnostic code for a step or support file that fails to load. See the error-code registry. */
export const AM1109 = "AM1109";

/**
 * Thrown when the standalone runtime cannot load the step and support files, for a cause that is not a diagnostic: a
 * file that did not compile or threw something else. It carries `AM1109` and exit code 3. The message names the files being loaded, because the failure can come from a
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

/**
 * The error for a step or support file that failed to load. A diagnostic the file threw (`AM2502`, `AM4501`, or one
 * found down the cause's own `cause` chain) is reported under its own code and text: a {@link ProjectError} with that one
 * finding, marked `loading`, exit code 3, with the file when exactly one file was loading and no stack. Anything else is
 * a {@link StepLoadError} (`AM1109`), as before (D-137).
 */
export const loadFailure = (cause: unknown, files: readonly string[] = []): StepLoadError | ProjectError => {
  const thrown = thrownDiagnosticOf(cause);
  if (thrown === undefined) {
    return new StepLoadError(cause, files);
  }
  const [file] = files;
  return new ProjectError([loadingDiagnostic(thrown, files.length === 1 && file !== undefined ? { file } : {})]);
};
