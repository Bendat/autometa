import { DiagnosticError } from "@autometa/errors";

/** The code of the error `extendEnsure` throws for a matcher it cannot take. In the `AM5xxx` range for assertions. */
export const INVALID_MATCHER_CODE = "AM5002";

/**
 * A matcher given to `extendEnsure` is not valid: its name belongs to the chain (a member the engine uses itself, such as
 * `not`, `value`, `tap`, `then` or one of its internals), or it is not a function. Thrown when the extension is made, so the
 * mistake shows at registration and not as a chain that quietly does something else.
 */
export class MatcherDefinitionError extends DiagnosticError {
  /** The name of the refused matcher. */
  public readonly matcher: string;

  constructor(matcher: string, reason: string) {
    super(INVALID_MATCHER_CODE, `the matcher "${matcher}" cannot be added to ensure: ${reason}`);
    this.name = "MatcherDefinitionError";
    this.matcher = matcher;
  }
}
