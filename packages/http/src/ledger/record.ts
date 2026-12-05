/**
 * The HTTP exchange record: what the ledger writes for each call, as a step attachment with the
 * media type below. `@autometa/http` owns the shape (OpenAPI design 7.1, D-55 item 4); readers
 * such as the coverage report take it from the Cucumber Messages stream.
 *
 * It holds no header or body values. Header and parameter *names* are listed, never what they
 * carried (design 8.5).
 */

/**
 * The media type of the attachment. `@autometa/messages` reserves the same string
 * (`HTTP_EXCHANGE_MEDIA_TYPE`); this package does not import it so that the client stays free of the
 * Messages writer, and a test keeps the two equal.
 */
export const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

/** How an exchange relates to an OpenAPI operation. Only `undocumented` is written until specs attach. */
export type HttpExchangeMatch = "tagged" | "matched" | "undocumented";

/**
 * `application/vnd.autometa.http-exchange+json`, version 1.
 *
 * A reader ignores fields it does not know: later versions of this package add the spec, operation
 * and conformance fields of the design without changing `v`.
 */
export interface HttpExchangeRecord {
  /** The record version. */
  readonly v: 1;
  /** Upper case: `GET`, `POST`. */
  readonly method: string;
  /**
   * The path template the request used, such as `/v1/orders/{id}`, when it had one. Absent for a
   * request built from literal route segments, which is why it is optional.
   */
  readonly template?: string;
  /** Always `undocumented` today: no spec is attached to the client. */
  readonly match?: HttpExchangeMatch;
  /** The final response's status. Absent when no response arrived (a timeout, a refused connection). */
  readonly status?: number;
  /** Milliseconds from the first attempt's start to the final outcome, retries and waits included. */
  readonly durationMs: number;
  /** How many requests were sent for this one call; `1` unless a retry policy sent more. */
  readonly attempts: number;
  /** The names of what was sent, sorted. Never values. */
  readonly params: {
    readonly query: readonly string[];
    /** Lower case. */
    readonly header: readonly string[];
  };
  /** The step the call was made from. Absent for a call made in a hook. */
  readonly step?: {
    readonly id: string;
    /** `Given`, `When`, `Then`, `And` or `But`, without trailing space. */
    readonly keyword: string;
    readonly text: string;
  };
  /** The id of the scenario run (the pickle) the call belongs to. */
  readonly scenario?: string;
  /** Present when the call ended without a response: the name of the error class, never its message. */
  readonly error?: { readonly type: string };
}

const DRAFT = "https://json-schema.org/draft/2020-12/schema" as const;

const nameList = { type: "array", items: { type: "string" } } as const;

/**
 * JSON Schema (draft 2020-12) for {@link HttpExchangeRecord}, for readers written in other
 * languages. Unknown properties are allowed on purpose.
 */
export const HTTP_EXCHANGE_SCHEMA = {
  $schema: DRAFT,
  $id: HTTP_EXCHANGE_MEDIA_TYPE,
  title: "Autometa HTTP exchange record, version 1",
  type: "object",
  required: ["v", "method", "durationMs", "attempts", "params"],
  properties: {
    v: { const: 1 },
    method: { type: "string" },
    template: { type: "string" },
    match: { enum: ["tagged", "matched", "undocumented"] },
    status: { type: "integer", minimum: 100, maximum: 599 },
    durationMs: { type: "number", minimum: 0 },
    attempts: { type: "integer", minimum: 1 },
    params: {
      type: "object",
      required: ["query", "header"],
      properties: { query: nameList, header: nameList },
    },
    step: {
      type: "object",
      required: ["id", "keyword", "text"],
      properties: { id: { type: "string" }, keyword: { type: "string" }, text: { type: "string" } },
    },
    scenario: { type: "string" },
    error: {
      type: "object",
      required: ["type"],
      properties: { type: { type: "string" } },
    },
  },
} as const;

/** The body to pass to `attach` for a record. */
export function httpExchangeAttachment(record: HttpExchangeRecord): {
  readonly mediaType: typeof HTTP_EXCHANGE_MEDIA_TYPE;
  readonly body: string;
} {
  return { mediaType: HTTP_EXCHANGE_MEDIA_TYPE, body: JSON.stringify(record) };
}
