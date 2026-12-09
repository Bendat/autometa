import { AutomationError } from "@autometa/errors";

/**
 * The codes of the errors the request builder raises itself, before or instead of a request: a path placeholder with no
 * value, a path value that would make a dot segment, a `.returns(...)` key that is not a status, a body `.raw(...)`
 * cannot send, a status expectation that does not parse, an `ensure.http.last(...)` that matches nothing. Each is listed
 * in the error-codes reference.
 */
export type HTTPBuilderErrorCode =
  | "AM4101"
  | "AM4102"
  | "AM4103"
  | "AM4104"
  | "AM4105"
  | "AM4106"
  | "AM4107"
  | "AM4108"
  | "AM4109";

/** A mistake in how a request was built or queried, with a stable code. The message starts with the code. */
export class HTTPBuilderError extends AutomationError {
  readonly code: HTTPBuilderErrorCode;

  constructor(code: HTTPBuilderErrorCode, message: string, options?: { cause?: unknown }) {
    super(`${code}: ${message}`, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "HTTPBuilderError";
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
