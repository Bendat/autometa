import { AutomationError } from "@autometa/errors";

/**
 * Codes of this package, in the `AM25xx` family of the suite tree.
 *
 * - `AM2520`: an env declaration is not valid (an inherited key redefined, a refinement used under another key, a bad default).
 * - `AM2523`: the env of a node could not be resolved: required keys are missing, or values do not parse.
 */
export type EnvErrorCode = "AM2520" | "AM2523";

export class EnvError extends AutomationError {
  readonly code: EnvErrorCode;

  constructor(code: EnvErrorCode, message: string) {
    super(`${code}  ${message}`);
    this.name = "EnvError";
    this.code = code;
  }
}

export const invalidEnv = (message: string): EnvError => new EnvError("AM2520", message);

/** A value that does not parse: thrown by a parser, collected by the resolver with the key it belongs to. */
export class ParseFailure extends Error {}
