import { DiagnosticError } from "@autometa/errors";
import type { Delivery } from "./types";

const MAX_KEYS = 12;
const MAX_TEXT = 60;

/**
 * What a body is, in a few words, for an error message: `an object with the keys a, b`, `text "..."`, `no body`.
 *
 * @example
 * ```ts
 * import { describeBody } from "@autometa/http/envelopes";
 *
 * const found = describeBody({ id: 1, drink: "latte" }); // an object with the keys id, drink
 * ```
 */
export function describeBody(body: unknown): string {
  if (body === undefined) return "no body";
  if (body === null) return "null";
  if (typeof body === "string") {
    const shown = body.length > MAX_TEXT ? `${body.slice(0, MAX_TEXT)}...` : body;
    return `text ${JSON.stringify(shown)}`;
  }
  if (body instanceof Uint8Array) return `${body.byteLength} bytes`;
  if (body instanceof ArrayBuffer) return `${body.byteLength} bytes`;
  if (Array.isArray(body)) return `an array of ${body.length}`;
  if (typeof body === "object") {
    const keys = Object.keys(body);
    if (keys.length === 0) return "an empty object";
    const listed = keys.slice(0, MAX_KEYS).join(", ");
    return `an object with the keys ${listed}${keys.length > MAX_KEYS ? ", ..." : ""}`;
  }
  return `the ${typeof body} ${String(body)}`;
}

/**
 * AM4509: a delivery is not the shape an envelope reads, or a message does not fit the shape an envelope writes. The
 * message starts with the code, names the envelope, says what it expected and what it found.
 *
 * ```text
 * AM4509: the delivery is not a pubsub-push message: expected a body with a 'message' object, found an object with the keys specversion, id, type.
 * ```
 *
 * An envelope of your own raises it the same way, so a wrong shape reads like the shipped ones:
 * `throw new EnvelopeError("my-envelope", "a body with 'items'", delivery)`.
 */
export class EnvelopeError extends DiagnosticError {
  /** The name of the envelope that refused. */
  readonly envelope: string;

  /**
   * @param envelope the envelope's name
   * @param expected what the envelope reads, or (with no `found`) why the message cannot be written
   * @param found the delivery, or text saying what was found. Left out when a message, not a delivery, is refused.
   */
  constructor(envelope: string, expected: string, found?: Delivery | string) {
    const text =
      found === undefined
        ? `the message cannot be wrapped as a ${envelope} message: ${expected}.`
        : `the delivery is not a ${envelope} message: expected ${expected}, found ${typeof found === "string" ? found : describeBody(found.body)}.`;
    super("AM4509", text);
    this.envelope = envelope;
    this.name = "EnvelopeError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
