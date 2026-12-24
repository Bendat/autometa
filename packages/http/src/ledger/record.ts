/**
 * The HTTP exchange record: what the ledger writes for each call, as a step attachment with the
 * media type below. `@autometa/http` owns the shape (OpenAPI design 7.1, D-55 item 4); readers
 * such as the coverage report take it from the Cucumber Messages stream.
 *
 * It holds no header or body values. Header and parameter *names* are listed, never what they
 * carried (design 8.5). The one URL it holds is that of a redirect hop, with its credentials masked.
 */

/**
 * The media type of the attachment. `@autometa/messages` reserves the same string
 * (`HTTP_EXCHANGE_MEDIA_TYPE`); this package does not import it so that the client stays free of the
 * Messages writer, and a test keeps the two equal.
 */
export const HTTP_EXCHANGE_MEDIA_TYPE = "application/vnd.autometa.http-exchange+json";

/**
 * How an exchange relates to an OpenAPI operation: `matched` by method and path against the spec
 * attached to the client, `undocumented` when there is no spec or the spec has no such operation.
 * `tagged` (the request named its operation) is reserved for `.operation(id)`, which does not exist yet.
 */
export type HttpExchangeMatch = "tagged" | "matched" | "undocumented";

/**
 * `application/vnd.autometa.http-exchange+json`, version 1.
 *
 * A reader ignores fields it does not know: later versions of this package add the conformance
 * fields of the design without changing `version`.
 */
export interface HttpExchangeRecord {
  /** The record version. */
  readonly version: 1;
  /** Upper case: `GET`, `POST`. */
  readonly method: string;
  /**
   * The path template the request used, such as `/v1/orders/{id}`, when it had one. Absent for a
   * request built from literal route segments, which is why it is optional.
   */
  readonly template?: string;
  /**
   * The name of the OpenAPI spec attached to the client, with {@link specHash}. Absent when the
   * client has no spec.
   */
  readonly spec?: string;
  /** `sha256:` and the digest of the spec the call was matched against, so a report names the exact document. */
  readonly specHash?: string;
  /** The matched operation's `operationId`, when `match` is not `undocumented`. */
  readonly operationId?: string;
  /** `matched`, or `undocumented` (the default: no spec, or the spec has no such operation). */
  readonly match?: HttpExchangeMatch;
  /**
   * Present (and `true`) when more than one template fitted the request and the tie-break chose
   * `template`: fewest parameter segments, then longest literal prefix. A spec author can fix it.
   */
  readonly ambiguous?: true;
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
  /** The trace of the call, when its requests carried a `traceparent`. */
  readonly trace?: HttpExchangeTrace;
  /** The step the call was made from. Absent for a call made in a hook. */
  readonly step?: {
    readonly id: string;
    /** `Given`, `When`, `Then`, `And` or `But`, without trailing space. */
    readonly keyword: string;
    readonly text: string;
  };
  /** Present when the call ended without a response: the name of the error class, never its message. */
  readonly error?: { readonly type: string };
  /**
   * The field shape of a JSON response body as it arrived, before any validator read it: sorted,
   * unique `path:type` entries such as `data.items[].sku:string`. Paths and JSON types, never
   * values; a map whose keys may be data is `path.*`. Absent for a body that is not JSON.
   */
  readonly fields?: readonly string[];
  /** Present when the caps cut `fields`: how many values were left out. */
  readonly fieldsTruncated?: number;
  /**
   * The redirects the client followed before the final response, in order: the status, the URL asked and the `Location` of
   * each hop. Absent when there were none. These are the one place the record holds a URL, and its credentials are masked:
   * the signed-URL parameters always, and any query parameter the client's `mask` names.
   */
  readonly redirects?: readonly HttpExchangeRedirect[];
  /**
   * What a rule revealed in this exchange, by name: headers, query parameters and body field paths that a wider scope
   * masks and a narrower one (`reveal`) shows. Never a value. The report marks them "shown by rule". Absent when nothing was.
   */
  readonly revealed?: {
    readonly headers?: readonly string[];
    readonly query?: readonly string[];
    readonly fields?: readonly string[];
  };
}

/** Where a call is in its trace: what its requests' `traceparent` headers said. */
export interface HttpExchangeTrace {
  /** 32 hex digits, shared by every request of one attempt of a scenario. */
  readonly traceId: string;
  /** The span id of each request sent, in order: one for each attempt. */
  readonly spanIds: readonly string[];
  /** The sampled flag of the requests. */
  readonly sampled: boolean;
  /** When the first of them was sent, in milliseconds since the epoch. */
  readonly startMs: number;
}

/** One redirect hop in a record (see {@link HttpExchangeRecord.redirects}). */
export interface HttpExchangeRedirect {
  /** The 3xx status of the hop. */
  readonly status: number;
  /** The URL asked, with credentials masked. */
  readonly url: string;
  /** The `Location` the server named, masked the same way. */
  readonly location?: string;
}

const DRAFT = "https://json-schema.org/draft/2020-12/schema" as const;

const nameList = { type: "array", items: { type: "string" } } as const;

/**
 * JSON Schema (draft 2020-12) for {@link HttpExchangeRecord}, for **readers**: unknown properties
 * are allowed on purpose, so a record written by a newer version still parses. This is the
 * published schema. See {@link HTTP_EXCHANGE_STRICT_SCHEMA} for the one this package tests with.
 */
export const HTTP_EXCHANGE_SCHEMA = {
  /** The JSON Schema dialect. */
  $schema: DRAFT,
  /** The schema's id, the attachment's media type. */
  $id: HTTP_EXCHANGE_MEDIA_TYPE,
  /** The schema's title. */
  title: "Autometa HTTP exchange record, version 1",
  /** A record is an object. */
  type: "object",
  /** The properties every record has. */
  required: ["version", "method", "durationMs", "attempts", "params"],
  /** The schema of each property of a record. */
  properties: {
    version: { const: 1 },
    method: { type: "string" },
    template: { type: "string" },
    spec: { type: "string" },
    specHash: { type: "string" },
    operationId: { type: "string" },
    ambiguous: { const: true },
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
    error: {
      type: "object",
      required: ["type"],
      properties: { type: { type: "string" } },
    },
    fields: {
      type: "array",
      items: { type: "string", pattern: ":(string|number|boolean|null|object|array)$" },
    },
    fieldsTruncated: { type: "integer", minimum: 1 },
    redirects: {
      type: "array",
      items: {
        type: "object",
        required: ["status", "url"],
        properties: {
          status: { type: "integer", minimum: 300, maximum: 399 },
          url: { type: "string" },
          location: { type: "string" },
        },
      },
    },
    revealed: {
      type: "object",
      properties: { headers: nameList, query: nameList, fields: nameList },
    },
    trace: {
      type: "object",
      required: ["traceId", "spanIds", "sampled", "startMs"],
      properties: {
        traceId: { type: "string", pattern: "^[0-9a-f]{32}$" },
        spanIds: { type: "array", items: { type: "string", pattern: "^[0-9a-f]{16}$" }, minItems: 1 },
        sampled: { type: "boolean" },
        startMs: { type: "number", minimum: 0 },
      },
    },
  },
} as const;

/** The schema with `additionalProperties: false` on every object, written out for the strict variant. */
function strict<T>(schema: T): T {
  if (Array.isArray(schema)) {
    return schema.map(strict) as unknown as T;
  }
  if (schema === null || typeof schema !== "object") {
    return schema;
  }
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    copy[key] = strict(value);
  }
  if (copy.type === "object" && "properties" in copy) {
    copy.additionalProperties = false;
  }
  return copy as T;
}

/**
 * The same schema with `additionalProperties: false` on every object. **This package's own tests
 * validate the records it writes against it**, so a field the record does not declare (a header
 * value, a body, a URL that slipped in) fails the test. Do not use it to read records: a reader
 * uses {@link HTTP_EXCHANGE_SCHEMA}, which accepts fields that later versions add.
 */
export const HTTP_EXCHANGE_STRICT_SCHEMA = {
  ...strict(HTTP_EXCHANGE_SCHEMA),
  /** The strict schema's own id. */
  $id: "application/vnd.autometa.http-exchange.strict+json",
  /** The strict schema's title. */
  title: "Autometa HTTP exchange record, version 1 (strict: no unknown fields)",
} as const;

/**
 * The body to pass to `attach` for a record.
 *
 * @example
 * ```ts
 * import { httpExchangeAttachment } from "@autometa/http";
 *
 * const { mediaType, body } = httpExchangeAttachment({
 *   version: 1,
 *   method: "GET",
 *   durationMs: 12,
 *   attempts: 1,
 *   params: { query: [], header: [] },
 * });
 * ```
 */
export function httpExchangeAttachment(record: HttpExchangeRecord): {
  readonly mediaType: typeof HTTP_EXCHANGE_MEDIA_TYPE;
  readonly body: string;
} {
  return { mediaType: HTTP_EXCHANGE_MEDIA_TYPE, body: JSON.stringify(record) };
}
