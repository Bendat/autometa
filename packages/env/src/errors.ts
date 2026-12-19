import { DiagnosticError } from "@autometa/errors";

/**
 * Codes of this package, in the `AM25xx` family of the suite tree.
 *
 * - `AM2521`: an env declaration is not valid (an inherited key redefined, a refinement used under another key, a bad default).
 * - `AM2524`: the env of a node could not be resolved: required keys are missing, or values do not parse.
 *
 * `AM2537` (a run id or a worker number that cannot be used) is raised by `run-identity.ts` as a plain `DiagnosticError`.
 */
export type EnvErrorCode = "AM2521" | "AM2524";

export class EnvError extends DiagnosticError {
  // Narrowed and assigned after `super`, not `declare`d: Playwright's Babel transform rejects `declare` fields.
  readonly code: EnvErrorCode;

  constructor(code: EnvErrorCode, message: string) {
    super(code, message);
    this.code = code;
    this.name = "EnvError";
  }
}

export const invalidEnv = (message: string): EnvError => new EnvError("AM2521", message);

/** The brand every {@link ParseFailure} carries, so a resolver can know one that another copy of this package threw. */
const PARSE_FAILURE = Symbol.for("@autometa/env/parse-failure");

/**
 * Whether `error` is a {@link ParseFailure}, from this copy of the package or another: a variable is declared by the
 * copy the project loads, and read by the copy of the tool that checks it (`autometa env check`), so `instanceof` is not
 * enough.
 */
export const isParseFailure = (error: unknown): error is ParseFailure =>
  error instanceof ParseFailure || (error instanceof Error && (error as { [PARSE_FAILURE]?: unknown })[PARSE_FAILURE] === true);

/** A value that does not parse: thrown by a parser, collected by the resolver with the key it belongs to. */
export class ParseFailure extends Error {
  /** @internal The brand {@link isParseFailure} reads. */
  readonly [PARSE_FAILURE] = true;

  /**
   * What to say when the variable is secret: a validator's own issue text may quote the value it was given, so a
   * failure that carries such text also carries a message that does not.
   */
  readonly safeMessage: string | undefined;

  constructor(message: string, safeMessage?: string) {
    super(message);
    this.safeMessage = safeMessage;
  }
}
