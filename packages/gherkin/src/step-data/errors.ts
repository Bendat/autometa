/**
 * Stable codes for the errors raised while a step's declared table or doc string is read.
 * They are the codes the redesign reserves for the same conditions, so a message keeps its code
 * when the check later moves to plan time.
 */
export const STEP_DATA_ERROR_CODES = {
  /** The step declares a table (not optional) and the feature step has none. */
  tableMissing: "AM2301",
  /** The feature step has a table, and the step declares none. */
  tableNotDeclared: "AM2302",
  /** A column the spec names has no matching header. */
  columnMissing: "AM2303",
  /** A header matches no column the spec names. */
  columnUnexpected: "AM2304",
  /** A cell does not match its column's parameter type, or the type is unknown. */
  cellMismatch: "AM2305",
  /** A required typed cell is empty. */
  cellEmpty: "AM2306",
  /** A schema column, or a row schema, rejects a value. */
  schemaRejected: "AM2307",
  /** A table or doc-string schema is asynchronous. */
  schemaAsync: "AM2308",
  /** The step declares a doc string (not optional) and the feature step has none. */
  docStringMissing: "AM2309",
  /** The feature step has a doc string, and the step declares none. It shares `AM2309` with a missing one. */
  docStringNotDeclared: "AM2309",
  /** The doc string's content type differs from the declared one. */
  contentTypeMismatch: "AM2310",
  /** The doc string is not valid JSON, or fails its schema. */
  docStringInvalid: "AM2311",
  /** Two headers map to the same key. */
  columnAmbiguous: "AM2312",
  /** A parameter type's transformer threw while converting a cell. */
  transformerFailed: "AM3301",
  /** A registered table or doc-string type's transformer threw. */
  typeTransformerFailed: "AM3302",
  /** A `DataTable` accessor was used wrongly: an index outside the table, a wrong shape. */
  tableMisuse: "AM3303",
} as const;

export type StepDataErrorCode =
  (typeof STEP_DATA_ERROR_CODES)[keyof typeof STEP_DATA_ERROR_CODES];

export interface StepDataErrorOptions {
  readonly cause?: unknown;
}

/**
 * Raised when a table or doc string a step declares does not fit its declaration. The message
 * starts with the code, for example `AM2305: ...`.
 */
export class StepDataError extends Error {
  readonly code: StepDataErrorCode;

  constructor(code: StepDataErrorCode, message: string, options: StepDataErrorOptions = {}) {
    super(`${code}: ${message}`);
    this.name = "StepDataError";
    this.code = code;
    if (options.cause !== undefined) {
      Object.defineProperty(this, "cause", {
        value: options.cause,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    }
  }
}

/** The code of a table or doc-string definition that is not valid. In `AM23xx`, with the declared-data codes. */
export const STEP_DATA_DEFINITION_ERROR_CODE = "AM2313";

/**
 * Raised where a table or doc-string type, spec or its options are defined (`tableOf`, `tableOf.schema`,
 * `docStringOf.json`, `defineTableType`, `defineDocStringType`) and the definition is not valid: a key the call does
 * not take, a missing name, a schema that is not a Standard Schema. Thrown when the file loads, not when a step runs.
 * It is a `TypeError`; the message starts with the code, `AM2313: ...`.
 */
export class StepDataDefinitionError extends TypeError {
  readonly code = STEP_DATA_DEFINITION_ERROR_CODE;

  constructor(message: string) {
    super(`${STEP_DATA_DEFINITION_ERROR_CODE}: ${message}`);
    this.name = "StepDataDefinitionError";
  }
}

/** Combines several problems found in one table into one error, each on its own line. */
export function combineStepDataErrors(
  problems: readonly StepDataError[],
  headline: string
): StepDataError {
  const [first] = problems;
  if (first === undefined) {
    throw new RangeError("combineStepDataErrors needs at least one problem");
  }
  if (problems.length === 1) {
    return first;
  }
  const limit = 10;
  const lines = problems.slice(0, limit).map((problem) => `  - ${problem.message}`);
  if (problems.length > limit) {
    lines.push(`  - ...and ${problems.length - limit} more`);
  }
  const error = new StepDataError(first.code, `${headline}\n${lines.join("\n")}`);
  return error;
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * What reading a table or doc string needs of a cancellation signal: an `AbortSignal` fits. It is
 * declared here, not as the global `AbortSignal`, so the package's declarations do not depend on
 * the Node or DOM typings that define that global.
 */
export interface CancellationSignal {
  readonly aborted: boolean;
}

/**
 * Thrown to stop reading a table or doc string once the step that asked for it has ended (it
 * timed out, or was abandoned). It is not a failure of the data and carries no code: the step
 * already has its outcome, so nobody reports this.
 */
export class StepDataCancelledError extends Error {
  constructor() {
    super("Reading the step's table or doc string was cancelled because the step has ended.");
    this.name = "StepDataCancelledError";
  }
}

/** Stops reading when the step has ended. Call it before every converter. */
export function throwIfCancelled(signal: CancellationSignal | undefined): void {
  if (signal?.aborted === true) {
    throw new StepDataCancelledError();
  }
}

/** In a catch block: a converter that failed after the step ended is a cancellation, not a failure. */
export function rethrowIfCancelled(error: unknown, signal: CancellationSignal | undefined): void {
  if (error instanceof StepDataCancelledError) {
    throw error;
  }
  throwIfCancelled(signal);
}
