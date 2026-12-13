import { DiagnosticError, isDiagnosticError } from "@autometa/errors";

/** The spec file cannot be read. */
export const AM4401 = "AM4401";
/** The spec is not valid YAML or JSON. */
export const AM4402 = "AM4402";
/** The `openapi` version is missing or not one Autometa reads. */
export const AM4403 = "AM4403";
/** The spec breaks a rule of the OpenAPI schema. */
export const AM4404 = "AM4404";
/** A `$ref` points at something that is not there. */
export const AM4405 = "AM4405";
/** A `$ref` that Autometa does not follow (a remote URL). */
export const AM4406 = "AM4406";
/** Two operations share an `operationId`. */
export const AM4407 = "AM4407";
/** An operation has no `operationId`, so one is derived from its method and path. */
export const AM4408 = "AM4408";
/** A path template and its path parameters do not agree. */
export const AM4409 = "AM4409";
/** Generated files are missing, changed or left over: `--check` found drift. */
export const AM4410 = "AM4410";
/** There is no spec to generate: none is configured, or the name asked for is not in the config. */
export const AM4411 = "AM4411";
/** A JSON Schema dialect the generator and the Standard JSON Schema output do not support. */
export const AM4413 = "AM4413";
/** An `operationId` the spec does not have. */
export const AM4414 = "AM4414";

/** A file in the output folder is not generated, and generating would overwrite it. */
export const AM4415 = "AM4415";
/** Two spec names resolve to the same output folder (on a case-insensitive filesystem). */
export const AM4417 = "AM4417";
/** A run stream given to `autometa coverage openapi` cannot be read, or holds no Cucumber Messages. */
export const AM4418 = "AM4418";
/** An option of `autometa coverage openapi` that cannot be used: a threshold or `--fail-on` value. */
export const AM4419 = "AM4419";

export type SpecDiagnosticCode =
  | typeof AM4401
  | typeof AM4402
  | typeof AM4403
  | typeof AM4404
  | typeof AM4405
  | typeof AM4406
  | typeof AM4407
  | typeof AM4408
  | typeof AM4409
  | typeof AM4410
  | typeof AM4411
  | typeof AM4413
  | typeof AM4414
  | typeof AM4415
  | typeof AM4417
  | typeof AM4418
  | typeof AM4419;

export type SpecSeverity = "error" | "warning";

/** One finding about a spec: a code, what is wrong, and where in the spec it is. */
export interface SpecDiagnostic {
  readonly code: SpecDiagnosticCode;
  readonly severity: SpecSeverity;
  readonly message: string;
  /** The file the finding is in, as an absolute path. */
  readonly file?: string | undefined;
  /** 1-based. */
  readonly line?: number | undefined;
  /** 1-based. */
  readonly column?: number | undefined;
  /** The JSON pointer of the offending part of the bundled document, when there is one. */
  readonly pointer?: string | undefined;
}

/** Exit code for a spec that cannot be loaded: a plan-time error (the CLI's exit code 2). */
export const SPEC_ERROR_EXIT_CODE = 2;

/**
 * Thrown when a spec cannot be loaded. It carries every problem found, not only the first, so a
 * spec author fixes them in one pass. A `DiagnosticError` (D-115): its code and detail are the first
 * error's, and it exits 2 (a plan-time error).
 */
export class SpecError extends DiagnosticError {
  readonly code: SpecDiagnosticCode;
  readonly diagnostics: readonly SpecDiagnostic[];

  constructor(diagnostics: readonly SpecDiagnostic[], options: { readonly cwd?: string | undefined } = {}) {
    const errors = diagnostics.filter((entry) => entry.severity === "error");
    const shown = errors.length > 0 ? errors : diagnostics;
    const [first] = shown as [SpecDiagnostic, ...SpecDiagnostic[]];
    super(first.code, describeFinding(first, options), {
      exitCode: SPEC_ERROR_EXIT_CODE,
      diagnostics,
      message:
        shown.length === 1
          ? formatDiagnostic(first, options)
          : `${shown.length} problems in the OpenAPI spec:\n${shown
              .map((entry) => `  ${formatDiagnostic(entry, options)}`)
              .join("\n")}`,
    });
    this.code = first.code;
    this.diagnostics = diagnostics;
    this.name = "SpecError";
  }
}

/**
 * True for a `SpecError`, even one made by another copy of this package. The main entry and
 * `@autometa/openapi/generate` are separate bundles, so `instanceof SpecError` is only safe
 * between values that came from the same entry. It answers by shape: a coded error named `SpecError`
 * with a list of findings.
 */
export const isSpecError = (error: unknown): error is SpecError =>
  isDiagnosticError(error) && error.name === "SpecError" && Array.isArray((error as Partial<SpecError>).diagnostics);

const relativeTo = (file: string, cwd: string | undefined): string => {
  if (cwd === undefined) {
    return file;
  }
  const normalisedCwd = cwd.replace(/\\/g, "/").replace(/\/$/, "");
  const normalisedFile = file.replace(/\\/g, "/");
  return normalisedFile.startsWith(`${normalisedCwd}/`) ? normalisedFile.slice(normalisedCwd.length + 1) : file;
};

/** The text of a finding after its code: where it is, then what is wrong. */
const describeFinding = (diagnostic: SpecDiagnostic, options: { readonly cwd?: string | undefined } = {}): string => {
  let where = "";
  if (diagnostic.file !== undefined) {
    where = relativeTo(diagnostic.file, options.cwd);
    if (diagnostic.line !== undefined) {
      where += `:${diagnostic.line}`;
      if (diagnostic.column !== undefined) {
        where += `:${diagnostic.column}`;
      }
    }
    where += " ";
  }
  return `${where}${diagnostic.message}`;
};

/** `AM4404 specs/cafe.yaml:12:5 info: must have required property 'version'`. */
export const formatDiagnostic = (
  diagnostic: SpecDiagnostic,
  options: { readonly cwd?: string | undefined } = {}
): string => `${diagnostic.code} ${describeFinding(diagnostic, options)}`;
