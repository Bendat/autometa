/**
 * One redaction for every surface (reporting 7.5). The Messages writer already masks every secret
 * it knows (`@autometa/env`), but a value it does not know can still be in the stream: a key typed
 * into a step, say. So every line is redacted when the report reads it, before it is parsed, and
 * the digest, the file and the screen never see the value. The viewer masks again what it shows.
 */

/** What a redacted value reads as. */
export const REDACTED = "•••• redacted";

/** Secret-shaped values: API keys, bearer tokens and JWTs. None of the patterns can cross a JSON quote or escape. */
export const SECRET_SHAPE =
  /(\bsk_(?:live|test)_\w+|\bBearer\s+[\w.-]{12,}|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/;
const SECRET_SHAPE_ALL = new RegExp(SECRET_SHAPE.source, "g");

/** One raw NDJSON line with its secret-shaped values replaced. */
export const redactLine = (line: string): string =>
  line.includes("sk_") || line.includes("Bearer") || line.includes("eyJ")
    ? line.replace(SECRET_SHAPE_ALL, REDACTED)
    : line;

/** A string that is, or holds, a redacted or secret-shaped value. */
export const isSecret = (text: string): boolean =>
  text.includes(REDACTED) || SECRET_SHAPE.test(text);

/** Text for people: anything still secret-shaped reads as "•••• redacted". */
export const redactLabel = (text: string): string =>
  text.replace(SECRET_SHAPE_ALL, REDACTED);

/**
 * Parses JSON the report is going to show, masking every string in it. Use it for a record or a document that names a
 * method or a path: a JSON escape can hide a value from `redactLine`, and once parsed here no view has to remember.
 */
export const parseRedacted = (json: string): unknown =>
  JSON.parse(json, (_, value: unknown) => (typeof value === "string" ? redactLabel(value) : value));
