import { DiagnosticError } from "@autometa/errors";

/**
 * A step bound by the plan cannot be run as recorded. The plan (`planProject`) binds every step of a
 * feature once, in the main process, and a worker executes that binding instead of matching the step
 * again. When it cannot, it stops with one of these rather than quietly picking another definition:
 *
 * - `AM1010`: the plan has no binding for the step, so the feature file changed after the manifest
 *   was written. It is thrown while the feature is registered, like a stale manifest found by `bind`.
 * - `AM1018`: the plan binds the step to a definition this scenario's steps environment does not have,
 *   or one whose expression does not match the step's text. The step fails with it when the scenario
 *   reaches it, so the rest of the file runs.
 *
 * AM1010 is a load error (exit code 3). AM1018 fails one scenario, so it is an ordinary test failure, as a step that
 * throws or an undefined step is, under every runner: it has no exit code.
 */
export type RecordedBindingCode = "AM1010" | "AM1018";

export class RecordedBindingError extends DiagnosticError {
  readonly code: RecordedBindingCode;
  /** The manifest the bindings were read from, when known. */
  readonly manifestPath?: string;
  /** The feature the step is in. */
  readonly uri?: string;
  readonly line?: number;

  constructor(
    code: RecordedBindingCode,
    message: string,
    details: { readonly manifestPath?: string | undefined; readonly uri?: string | undefined; readonly line?: number | undefined } = {}
  ) {
    // AM1010 is a load error (exit code 3). AM1018 is a failure of the step that reaches it, so it has no exit code.
    super(code, message, code === "AM1010" ? { exitCode: 3 } : {});
    this.code = code;
    this.name = "RecordedBindingError";
    if (details.manifestPath !== undefined) {
      this.manifestPath = details.manifestPath;
    }
    if (details.uri !== undefined) {
      this.uri = details.uri;
    }
    if (details.line !== undefined) {
      this.line = details.line;
    }
  }
}
