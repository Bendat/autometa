import { DiagnosticError } from "@autometa/errors";
import { errorView } from "./errors";

/**
 * The codes of the errors the client raises when it cannot read a response body as the response says it is (D-163):
 * `AM4110` for a body that is not JSON where JSON was expected, `AM4111` for text in a charset the runtime cannot
 * decode. Each is listed in the error-codes reference.
 */
export type HTTPBodyErrorCode = "AM4110" | "AM4111";

/** How much of an unreadable body the message quotes. */
const BODY_EXCERPT_LENGTH = 500;

export interface HTTPBodyErrorDetails {
  /** The response's status. */
  readonly status: number;
  /** The media type of the response, or `undefined` when it had none. */
  readonly contentType?: string | undefined;
  /** The start of the body as plain text, when it is text. */
  readonly excerpt?: string | undefined;
  readonly cause?: unknown;
}

/**
 * A response body that cannot be read the way it was declared: it says it is JSON and is not, or it is text in a charset
 * this runtime does not know. It has a code, and the message starts with it, then the status, the content type and the
 * start of the body, so a 502 page behind a gateway that said `application/json` shows what the server really sent.
 *
 * The excerpt is masked like the rest of an {@link HTTPError}: a `.secret()` value in the body never appears.
 */
export class HTTPBodyError extends DiagnosticError {
  readonly code: HTTPBodyErrorCode;
  readonly status: number;
  readonly contentType: string | undefined;
  readonly excerpt: string | undefined;

  constructor(code: HTTPBodyErrorCode, message: string, details: HTTPBodyErrorDetails) {
    super(code, message, details.cause === undefined ? {} : { cause: details.cause });
    this.code = code;
    this.name = "HTTPBodyError";
    this.status = details.status;
    this.contentType = details.contentType;
    this.excerpt = details.excerpt;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** The start of a body as plain text, with no colour codes (an exception message goes to reports, JSON documents and logs). */
export function excerptOf(body: string): string {
  // Masked before it is cut, so a secret never straddles the cut.
  const mask = errorView()?.text;
  const masked = mask ? mask(body) : body;
  return masked.length > BODY_EXCERPT_LENGTH ? `${masked.slice(0, BODY_EXCERPT_LENGTH)}...` : masked;
}
