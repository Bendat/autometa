import { AutomationError } from "./automation-error";

/** Where the error-code reference lives. A code's section is this address, then `#` and the code in lower case. */
export const ERROR_CODES_URL = "https://bendat.github.io/autometa/docs/reference/error-codes";

/** `info` is a finding that never fails a command. */
export type DiagnosticSeverity = "error" | "warning" | "info";

/**
 * The smallest shape the lists of findings share: a code, a severity and one message. The project's
 * and the OpenAPI package's diagnostics extend it with the fields only they have (a file, a line, a key).
 */
export interface Diagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
}

/** `AM1004 error: text`, the one-line form of a finding: the code, the severity, a colon and the text. */
export const formatDiagnostic = (diagnostic: Diagnostic): string =>
  `${diagnostic.code} ${diagnostic.severity}: ${diagnostic.message}`;

export interface DiagnosticErrorOptions {
  /** What caused the error. Set the way {@link AutomationError} sets it: not enumerable. */
  readonly cause?: unknown;
  /** The exit code a command stops with (2 for a usage or config error, 3 for a load error). Leave it out for an error that fails a step. */
  readonly exitCode?: number;
  /** The findings an error that stands for several of them carries. `code` and `detail` are the first one's. */
  readonly diagnostics?: readonly Diagnostic[];
  /** The message when it is not `<code>: <detail>`: the list an error with `diagnostics` renders. */
  readonly message?: string;
}

const CODE_SHAPE = /^AM\d{4}$/u;

/**
 * An error that says Autometa is used or set up wrongly: a declaration, a config, a selection, the data
 * of a step, a request built wrongly, a file that will not load. It has a code, and the code is in the
 * message (`AM2507: text`) so that a test runner that prints only the message prints the code too.
 *
 * An error that says the thing under test did not do what the scenario expected (a failed assertion, a
 * response with the wrong status, a step that ran out of time) is not one of these: it has no code.
 *
 * Recognise one with {@link isDiagnosticError}, which answers by shape and so holds between two copies of
 * this package (an ES module and a CommonJS one), where `instanceof` does not.
 */
export class DiagnosticError extends AutomationError {
  /** `AM` and four digits. */
  readonly code: string;
  /** The text without the code. */
  readonly detail: string;
  /** The exit code a command stops with. Absent on an error that fails a step. */
  readonly exitCode?: number;
  /** For an error that stands for several findings: the findings. */
  readonly diagnostics?: readonly Diagnostic[];

  constructor(code: string, detail: string, options: DiagnosticErrorOptions = {}) {
    const { cause, exitCode, diagnostics, message } = options;
    super(message ?? `${code}: ${detail}`, cause === undefined ? {} : { cause });
    this.name = "DiagnosticError";
    this.code = code;
    this.detail = detail;
    if (exitCode !== undefined) {
      this.exitCode = exitCode;
    }
    if (diagnostics !== undefined) {
      this.diagnostics = diagnostics;
    }
  }

  /**
   * The code's section in the error-code reference. A getter on the prototype, not a property of the
   * error, so it does not show in the serialised form of an error that a test runner prints.
   */
  get docs(): string {
    return `${ERROR_CODES_URL}#${this.code.toLowerCase()}`;
  }
}

/**
 * True for an error with an Autometa code: an `Error` whose `code` is `AM` and four digits. It answers by
 * shape, because a config file (an ES module) and the CLI (CommonJS) hold two copies of this package, and
 * an error from one is not an `instanceof` the other's class. Use `instanceof DiagnosticError` only in a
 * package's own tests.
 */
export const isDiagnosticError = (value: unknown): value is DiagnosticError => {
  if (!(value instanceof Error)) {
    return false;
  }
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" && CODE_SHAPE.test(code);
};

/**
 * The lines a command prints for an error that stops it, without printing them:
 *
 * - the error's `message` when it stands for a list of findings (`diagnostics`), else the one-line form of a
 *   finding, `AM1206 error: <detail>`, so a thrown error and a listed finding read alike. An error that has a
 *   code but no `detail` (a plain `Error` that someone gave a `code`) is printed as its message, as it is;
 * - for a load error (exit code 3) whose cause is an `Error`, the cause's stack;
 * - one line, `See <docs>`, for the error's code.
 */
export const formatDiagnosticError = (error: DiagnosticError): string[] => {
  const lines: string[] = [];
  const listed = Array.isArray(error.diagnostics) && error.diagnostics.length > 0;
  lines.push(
    listed || typeof error.detail !== "string"
      ? error.message
      : formatDiagnostic({ code: error.code, severity: "error", message: error.detail })
  );
  const cause: unknown = error.cause;
  if (error.exitCode === 3 && cause instanceof Error && typeof cause.stack === "string" && cause.stack.length > 0) {
    lines.push(cause.stack);
  }
  lines.push(`See ${ERROR_CODES_URL}#${error.code.toLowerCase()}`);
  return lines;
};
