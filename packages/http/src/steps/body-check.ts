import { bytesOf, describeNonJsonBody } from "../content-type";
import type { HTTPResponse } from "../http-response";

const isStructured = (template: unknown): boolean =>
  Array.isArray(template) || (typeof template === "object" && template !== null);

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
