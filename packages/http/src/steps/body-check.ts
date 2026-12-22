import { bytesOf, describeNonJsonBody } from "../content-type";
import type { HTTPResponse } from "../http-response";

const JEST_ASYMMETRIC = Symbol.for("jest.asymmetricMatcher");

/** An asymmetric matcher (`is.any(String)`, `is.stringContaining(...)`, a custom matcher): it decides for itself what fits. */
const isMatcher = (value: object): boolean =>
  JEST_ASYMMETRIC in value ||
  (value as { $$typeof?: unknown }).$$typeof === JEST_ASYMMETRIC ||
  typeof (value as { asymmetricMatch?: unknown }).asymmetricMatch === "function";

/**
 * A payload that is JSON written out: a list, or a plain object that is not a matcher. A matcher (and any other object a
 * template compiles to a matcher) is left to run against the body, whatever the body is.
 */
const isStructured = (template: unknown): boolean => {
  if (Array.isArray(template)) {
    return true;
  }
  if (typeof template !== "object" || template === null || isMatcher(template)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(template);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Throws a clear failure when a response body cannot be compared with the payload a step wrote (D-163): the response is
 * bytes (an image, a file), which no payload can match, or text that was not sent as JSON, which a JSON payload (an
 * object or a list) cannot match. Without this the comparison runs and fails with a diff of a string against an object,
 * which does not say that the server sent a page, not JSON. A text body checked against text, and a JSON body checked
 * against JSON, pass through to the comparison as before.
 */
export function assertComparable(response: HTTPResponse<unknown>, template: unknown): void {
  const what = describeNonJsonBody(response.data, response.headers);
  if (what === undefined) {
    return;
  }
  if (bytesOf(response.data) !== undefined) {
    throw new Error(
      `the response body is ${what}, not JSON, so it cannot be compared with a payload. ` +
        `Check it in a custom check, or read it as text with .parseAs("text") on the client.`
    );
  }
  if (isStructured(template)) {
    throw new Error(
      `the response body is ${what}, not JSON, so it cannot be compared with a JSON payload. ` +
        `If the server sends JSON under the wrong content type, call .parseAs("json") on the client.`
    );
  }
}

/**
 * The same for a message's payload, which has no headers to say what it is: bytes cannot be compared with a payload, and
 * text cannot be compared with a JSON one.
 */
export function assertPayloadComparable(payload: unknown, template: unknown): void {
  const bytes = bytesOf(payload);
  if (bytes !== undefined) {
    throw new Error(
      `the message payload is ${bytes.byteLength} bytes, not JSON, so it cannot be compared with a payload. ` +
        `Read it with the envelope's unwrap in a custom check.`
    );
  }
  if (typeof payload === "string" && isStructured(template)) {
    throw new Error("the message payload is text, not JSON, so it cannot be compared with a JSON payload.");
  }
}
