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

/** What an {@link HTTPBodyError} records about the response it could not read. */
export interface HTTPBodyErrorDetails {
  /** The response's status. */
  readonly status: number;
  /** The media type of the response, or `undefined` when it had none. */
  readonly contentType?: string | undefined;
  /** The start of the body as plain text, when it is text. */
  readonly excerpt?: string | undefined;
  /** The underlying error, such as the decoder's. */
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
  /** The response's status. */
  readonly status: number;
  /** The media type of the response, or `undefined` when it had none. */
  readonly contentType: string | undefined;
  /** The start of the body as text, with secrets masked, when there is one. */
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

/** How much of the JSON parser's own words an AM4110 message keeps. */
const REASON_LENGTH = 300;

/** A body with its secrets masked, whole: the mask is applied before any cut, so a secret never straddles one. */
export function maskedBody(body: string): string {
  const mask = errorView()?.text;
  return mask ? mask(body) : body;
}

/**
 * Why `text` is not JSON, in the parser's words, without disclosing what the parser would quote. A parser such as V8's
 * quotes a window of the body around the failure, which can be far past the excerpt and can hold a secret (or the cut
 * half of one that the redactor then no longer recognises). So the body is masked first and parsed again: the window then
 * holds only masked text. Bounded in length.
 */
export function parserReason(text: string): string {
  try {
    JSON.parse(maskedBody(text));
    return "it is not valid JSON";
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    return why.length > REASON_LENGTH ? `${why.slice(0, REASON_LENGTH)}...` : why;
  }
}

/** The start of a body as plain text, with no colour codes (an exception message goes to reports, JSON documents and logs). */
export function excerptOf(body: string): string {
  // Masked before it is cut, so a secret never straddles the cut.
  const masked = maskedBody(body);
  return masked.length > BODY_EXCERPT_LENGTH ? `${masked.slice(0, BODY_EXCERPT_LENGTH)}...` : masked;
}
