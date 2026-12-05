/**
 * A step bound by the plan cannot be run as recorded. The plan (`planProject`) binds every step of a
 * feature once, in the main process, and a worker executes that binding instead of matching the step
 * again. When it cannot, it stops with one of these rather than quietly picking another definition:
 *
 * - `AM1010`: the plan has no binding for the step, so the feature file changed after the manifest
 *   was written. It is thrown while the feature is registered, like a stale manifest found by `bind`.
 * - `AM1016`: the plan binds the step to a definition this scenario's steps environment does not have,
 *   or one whose expression does not match the step's text. The step fails with it when the scenario
 *   reaches it, so the rest of the file runs.
 *
 * Both are load errors (exit code 3).
 */
export type RecordedBindingCode = "AM1010" | "AM1016";

export class RecordedBindingError extends Error {
  readonly code: RecordedBindingCode;
  /** The same exit code as a stale manifest: it is a load error. */
  readonly exitCode = 3;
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
    super(`${code} error: ${message}`);
    this.name = "RecordedBindingError";
    this.code = code;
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
