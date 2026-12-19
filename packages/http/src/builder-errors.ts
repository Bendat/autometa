import { DiagnosticError } from "@autometa/errors";

/**
 * The codes of the errors the request builder raises itself, before or instead of a request: a path placeholder with no
 * value, a path value that would make a dot segment, a `.returns(...)` key that is not a status, a body `.raw(...)`
 * cannot send, a status expectation that does not parse, an `ensure.http.last(...)` that matches nothing, a `spec` name
 * the config does not have, a redirect the client cannot follow (`AM4113`), a `mask`, `reveal` or `redirects` option that is not
 * valid (`AM4114`). Each is listed
 * in the error-codes reference. A failed expectation of a response is not one of these: it has no code (see `HTTPStatusError`).
 */
export type HTTPBuilderErrorCode =
  | "AM4101"
  | "AM4102"
  | "AM4104"
  | "AM4105"
  | "AM4106"
  | "AM4107"
  | "AM4108"
  | "AM4109"
  | "AM4112"
  | "AM4113"
  | "AM4114";

/** A mistake in how a request was built or queried, with a stable code. The message starts with the code. */
export class HTTPBuilderError extends DiagnosticError {
  readonly code: HTTPBuilderErrorCode;

  constructor(code: HTTPBuilderErrorCode, message: string, options?: { cause?: unknown }) {
    super(code, message, { cause: options?.cause });
    this.code = code;
    this.name = "HTTPBuilderError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
