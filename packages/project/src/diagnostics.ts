import { AutomationError, DiagnosticError, isDiagnosticError } from "@autometa/errors";

import {
  INTROSPECTION_CODES,
  AM1002,
  AM1010,
  AM1011,
  AM1015,
  AM2506,
  formatDiagnostic,
  type ProjectDiagnostic,
} from "./pure/diagnostics";
import { toPosix } from "./pure/paths";

export {
  AM1001,
  AM1002,
  AM1004,
  AM1006,
  AM1015,
  AM1010,
  AM1011,
  AM1027,
  AM1028,
  AM1101,
  AM1102,
  AM1103,
  AM1104,
  AM1105,
  AM1108,
  AM1109,
  AM1110,
  AM1201,
  AM1202,
  AM1203,
  AM1204,
  AM1205,
  AM1207,
  AM2101,
  AM2102,
  AM2103,
  AM2104,
  AM2106,
  AM2107,
  AM2108,
  AM2109,
  AM2113,
  AM2114,
  AM2115,
  AM2301,
  AM2302,
  AM2303,
  AM2304,
  AM2309,
  AM2312,
  AM2402,
  AM2504,
  AM2506,
  AM2519,
  AM2523,
  AM2524,
  AM2525,
  AM2526,
  AM2531,
  AM2532,
  AM7001,
  AM7002,
  AM7003,
  AM7004,
  INTROSPECTION_CODES,
  INTROSPECTION_RULES,
  formatDiagnostic,
  type AutometaCode,
  type DiagnosticSeverity,
  type ProjectDiagnostic,
  type ProjectDiagnosticCode,
} from "./pure/diagnostics";

/**
 * Exit code for a config error: a usage mistake, a missing config or an unknown config key.
 * The same table gives 1 for failed scenarios and 3 for a load error.
 */
export const CONFIG_ERROR_EXIT_CODE = 2;

/** Exit code for a load error: a config file that threw while loading, a stale or unreadable manifest, or a project file that failed to load. */
export const LOAD_ERROR_EXIT_CODE = 3;

/**
 * The codes that are load errors (exit 3); every other project diagnostic is a config error (exit 2), unless the finding is marked
 * `loading`: a diagnostic a project file threw while it loaded (AM2502, AM4501, AM2533, ...) is a load error whatever its code.
 */
// AM1021 is `@autometa/errors`': two packages disagree about the version of a state they share (D-114).
const LOAD_ERROR_CODES: ReadonlySet<string> = new Set([AM1002, AM1010, AM1011, AM1015, AM2506, "AM1021", ...INTROSPECTION_CODES]);

/**
 * The exit code for a set of error diagnostics: 3 when any is a load error, else 2. Exit 3 outranks
 * 2, because the load error is usually the cause of the other.
 */
export const exitCodeOfDiagnostics = (diagnostics: readonly ProjectDiagnostic[]): number =>
  diagnostics.some((diagnostic) => diagnostic.loading === true || LOAD_ERROR_CODES.has(diagnostic.code)) ? LOAD_ERROR_EXIT_CODE : CONFIG_ERROR_EXIT_CODE;

/**
 * The diagnostic a project file threw while it loaded: the error itself when it has an Autometa code, else the first one
 * down its `cause` chain (five levels, as the loader's other checks walk it). It answers by shape (`isDiagnosticError`),
 * so an error made by a project's own copy of `@autometa/errors` counts.
 */
export const thrownDiagnosticOf = (error: unknown, depth = 0): DiagnosticError | undefined => {
  if (!(error instanceof Error) || depth > 5) {
    return undefined;
  }
  return isDiagnosticError(error) ? error : thrownDiagnosticOf((error as { cause?: unknown }).cause, depth + 1);
};

/** The text of a diagnostic without its code: its `detail`, else its message with a leading `AM1234: ` taken off. */
export const diagnosticText = (error: DiagnosticError): string => {
  if (typeof error.detail === "string") {
    return error.detail;
  }
  const prefix = `${error.code}:`;
  return error.message.startsWith(prefix) ? error.message.slice(prefix.length).trim() : error.message;
};

/**
 * The finding for a diagnostic a project file threw while it loaded: its own code, its text as the message, `loading`
 * (a load error, exit code 3, whatever the code), and the file and line when they are known. The file is shown with
 * forward slashes on every platform. There is no stack: the code and the text are what a person looks up.
 */
export const loadingDiagnostic = (
  error: DiagnosticError,
  where: { readonly file?: string; readonly line?: number } = {}
): ProjectDiagnostic => ({
  code: error.code as ProjectDiagnostic["code"],
  severity: "error",
  message: diagnosticText(error),
  ...(where.file !== undefined ? { file: toPosix(where.file) } : {}),
  ...(where.line !== undefined ? { line: where.line } : {}),
  loading: true,
});

/**
 * Thrown when a project problem stops the command. It carries the error diagnostics and the
 * exit code the CLI should use: 2 for a config or selection error, 3 for a load error (a stale or
 * unreadable manifest). Exit 3 outranks 2 when both are present.
 */
export class ProjectError extends DiagnosticError {
  readonly code: ProjectDiagnostic["code"];
  readonly exitCode: number;
  readonly diagnostics: readonly ProjectDiagnostic[];

  constructor(diagnostics: readonly ProjectDiagnostic[], options: { readonly cause?: unknown } = {}) {
    const [first] = diagnostics;
    if (!first) {
      throw new TypeError("ProjectError needs at least one diagnostic");
    }
    // `code` and `detail` are the first finding's; the message is the list, one finding to a line.
    const exitCode = exitCodeOfDiagnostics(diagnostics);
    super(first.code, first.message, {
      message: diagnostics.map(formatDiagnostic).join("\n"),
      exitCode,
      diagnostics,
      ...(options.cause !== undefined ? { cause: options.cause } : {}),
    });
    this.name = "ProjectError";
    this.code = first.code;
    this.exitCode = exitCode;
    this.diagnostics = diagnostics;
  }

  /**
   * An error with an Autometa code that carries a list of findings. Answered by shape, so it holds between
   * two copies of the package, and keeps a ProjectError that a config re-throws from being wrapped in AM1002 twice.
   */
  static isProjectError(value: unknown): value is ProjectError {
    return isDiagnosticError(value) && Array.isArray((value as { diagnostics?: unknown }).diagnostics);
  }
}

/** What the class is called in any build of `@autometa/errors`. */
const AUTOMATION_ERROR_NAME = /^_*AutomationError\d*$/u;

/**
 * True for an uncoded error built by any copy of `@autometa/errors`' `AutomationError` (or a subclass of it); a coded
 * error is recognised by `isDiagnosticError`.
 * An ESM config imports the package's ES module and the CommonJS CLI the CommonJS one, so the same
 * validation error is an instance of two different classes and `instanceof` fails across them. The
 * constructor names along the prototype chain are alike in both: the ES build names the class
 * `_AutomationError`, and a bundler may add a numeric suffix to avoid a clash.
 */
const inheritsAutomationError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  for (let prototype: unknown = Object.getPrototypeOf(error); prototype !== null && prototype !== undefined; prototype = Object.getPrototypeOf(prototype)) {
    const name = (prototype as { constructor?: { name?: unknown } }).constructor?.name;
    if (typeof name === "string" && AUTOMATION_ERROR_NAME.test(name)) {
      return true;
    }
  }
  return false;
};

/**
 * True for an error a config file raises to say its settings are wrong: a schema failure (zod's
 * `ZodError`) or one of Autometa's own coded errors from `defineConfig`. Those are not load
 * failures, so they keep their own report and exit status.
 */
export const isConfigValidationError = (error: unknown): boolean =>
  error instanceof AutomationError ||
  isDiagnosticError(error) ||
  inheritsAutomationError(error) ||
  (error instanceof Error && (error.name === "ZodError" || Array.isArray((error as { issues?: unknown }).issues)));

const AM4417_PREFIX = "AM4417: ";

/** The text of the AM4417 issue of a schema failure that carries one, from `defineConfig`'s zod error. */
const sharedFolderIssue = (error: unknown): string | undefined => {
  const issues = (error as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(issues)) return undefined;
  for (const issue of issues) {
    const message = (issue as { message?: unknown } | null)?.message;
    if (typeof message === "string" && message.startsWith(AM4417_PREFIX)) return message.slice(AM4417_PREFIX.length);
  }
  return undefined;
};

/**
 * What a config file that throws while loading becomes: an `AM1002` `ProjectError` (exit code 3)
 * that names the file and carries the original error as its cause. A validation error is returned
 * unchanged (see {@link isConfigValidationError}).
 */
export const configLoadFailure = (configPath: string, cause: unknown): unknown => {
  const folderIssue = sharedFolderIssue(cause);
  if (folderIssue !== undefined) {
    // AM4417: two OpenAPI spec names that share an output folder. A coded error with exit code 2, naming the file.
    return new DiagnosticError("AM4417", `${folderIssue} (config file: ${toPosix(configPath)})`, { exitCode: 2, cause });
  }
  if (isConfigValidationError(cause)) {
    return cause;
  }
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new ProjectError(
    [
      {
        code: AM1002,
        severity: "error",
        message: `The config file "${configPath}" threw while loading: ${reason}`,
        configPath,
      },
    ],
    { cause }
  );
};
