import type { Duration } from "@autometa/assertions";
import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";

type Enumerate<
  N extends number,
  Acc extends number[] = []
> = Acc["length"] extends N
  ? Acc[number]
  : Enumerate<N, [...Acc, Acc["length"]]>;

export type IntRange<From extends number, To extends number> =
  | Exclude<Enumerate<To>, Enumerate<From>>
  | From;

/** The HTTP methods the client sends. */
export type HTTPMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "DELETE"
  | "PATCH"
  | "HEAD"
  | "OPTIONS"
  | "QUERY"
  | "TRACE"
  | "CONNECT";

/**
 * Options handed to the transport, per call or per client. The client also reads `redirects`, `keepCredentials` and,
 * per call, `mask`.
 */
export type HTTPAdditionalOptions<T = Record<string, unknown>> = Partial<T> &
  Record<string, unknown>;

/** Minimal structural type for any synchronous Standard Schema v1 validator. */
export interface StandardSchemaParser<Out = unknown> {
  /** The Standard Schema v1 marker: version, vendor and `validate`. */
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    validate(
      value: unknown
    ):
      | { readonly value: Out; readonly issues?: undefined }
      | { readonly issues: readonly { readonly message: string; readonly path?: readonly unknown[] }[] }
      | Promise<
          | { readonly value: Out; readonly issues?: undefined }
          | { readonly issues: readonly { readonly message: string; readonly path?: readonly unknown[] }[] }
        >;
  };
}

/**
 * What validates a response body: a synchronous Standard Schema, an object with `parse` or `validate`, or a function.
 */
export type SchemaParser =
  | StandardSchemaParser
  | { parse: (data: unknown) => unknown }
  | { validate: (data: unknown) => unknown }
  | ((data: unknown) => unknown);

/** An HTTP status from 100 to 599. */
export type StatusCode = IntRange<100, 600>;

/** Runs before a request is sent; it may change the request and may be async. */
export type RequestHook = <T = unknown>(state: HTTPRequest<T>) => unknown;
/** Runs when a response has arrived; it may be async. */
export type ResponseHook<T> = (state: HTTPResponse<T>) => unknown;

/** What a `retryOn` predicate is told about a failed attempt. */
export interface HTTPRetryContext {
  /** What the attempt threw. */
  error: unknown;
  /** Which retry this would be, from 1. */
  attempt: number;
  /** The request that failed. */
  request: HTTPRequest<unknown>;
  /** The response, when the failure came with one. */
  response?: HTTPResponse<unknown>;
}

/** Says whether to retry a failed attempt; it replaces the default rule. */
export type HTTPRetryPredicate = (
  context: HTTPRetryContext
) => boolean | Promise<boolean>;

/**
 * How a numeric `delay` (or the default 100ms base) grows between retries.
 * - `linear` (default, the historical behaviour): `delay * attempt`
 * - `fixed`: `delay` every time
 * - `exponential`: `delay * 2^(attempt - 1)`
 */
export type HTTPRetryBackoff = "fixed" | "linear" | "exponential";

/** When and how often a failed call is re-sent. */
export interface HTTPRetryOptions {
  /** The most retries, so the call sends at most `attempts + 1` requests. */
  attempts: number;
  /**
   * Base delay in milliseconds (see `backoff`), or a function returning the
   * exact delay for a given attempt (in which case `backoff` is ignored).
   *
   * @defaultValue 100
   */
  delay?: number | ((attempt: number) => number | Promise<number>);
  /**
   * Growth strategy applied to a numeric (or default) `delay`. Defaults to `linear`.
   */
  backoff?: HTTPRetryBackoff;
  /**
   * Decides which failures are retried.
   *
   * Default: transport failures, and errors carrying a status of 500 or above.
   */
  retryOn?: HTTPRetryPredicate;
}

/** What `until` is told beside the response. */
export interface HTTPPollContext {
  /** 1-based number of the request that produced the response being evaluated. */
  attempt: number;
  /** Milliseconds elapsed since polling started. */
  elapsedMs: number;
}

/** How {@link HTTP.poll} repeats a request: the condition to meet, the wait between requests and the budget. */
export interface HTTPPollOptions<TResponse = unknown> {
  /**
   * Called with every response. Polling stops and the response is returned as
   * soon as this resolves to `true`.
   */
  until: (
    response: HTTPResponse<TResponse>,
    context: HTTPPollContext
  ) => boolean | Promise<boolean>;
  /**
   * Fixed wait between requests (milliseconds, or a string such as `'500ms'`),
   * or a function receiving the 1-based attempt number that was just
   * evaluated. Defaults to 1000.
   */
  interval?: Duration | ((attempt: number) => Duration);
  /**
   * Overall time budget (milliseconds, or a string such as `'30s'`). Once
   * exceeded the poll fails with an `HTTPPollTimeoutError`. At least one of
   * `timeout` / `attempts` is required.
   *
   * Default: no time limit (then `attempts` is required).
   */
  timeout?: Duration;
  /**
   * Maximum number of requests to send. At least one of `timeout` / `attempts`
   * is required.
   *
   * Default: no limit (then `timeout` is required).
   */
  attempts?: number;
  /**
   * HTTP method to poll with. Defaults to `GET`.
   */
  method?: HTTPMethod;
  /**
   * Extra transport options for each request.
   *
   * Default: none.
   */
  requestOptions?: HTTPAdditionalOptions<unknown>;
}

/**
 * What {@link HTTP.poll} takes on a request whose response type is known: the same options, with `until` given that
 * response type (the union `.returns({ ... })` describes) instead of `HTTPResponse<TResponse>`.
 */
export type HTTPPollOptionsOf<TResult> = Omit<HTTPPollOptions, "until"> & {
  /** Called with every response; polling stops when it returns `true`. */
  until: (response: TResult, context: HTTPPollContext) => boolean | Promise<boolean>;
};

export type QueryParamPrimitive = string | number | boolean | null | undefined;
export type QueryParamValue =
  | QueryParamPrimitive
  | QueryParamValue[]
  | { [key: string]: QueryParamValue };

export type QueryParamSerializer = (
  params: Record<string, QueryParamValue>
) => string;

export type QueryParamArrayFormat =
  | "repeat"
  | "brackets"
  | "indices"
  | "comma"
  | "json";

export type QueryParamObjectFormat = "brackets" | "dot" | "json";

export interface QueryParamSerializationOptions {
  arrayFormat?: QueryParamArrayFormat;
  objectFormat?: QueryParamObjectFormat;
  serializer?: QueryParamSerializer | null;
}
