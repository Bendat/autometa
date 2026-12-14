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

export type HTTPAdditionalOptions<T = Record<string, unknown>> = Partial<T> &
  Record<string, unknown>;

/** Minimal structural type for any synchronous Standard Schema v1 validator. */
export interface StandardSchemaParser<Out = unknown> {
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

export type SchemaParser =
  | StandardSchemaParser
  | { parse: (data: unknown) => unknown }
  | { validate: (data: unknown) => unknown }
  | ((data: unknown) => unknown);

export type StatusCode = IntRange<100, 600>;

export type RequestHook = <T = unknown>(state: HTTPRequest<T>) => unknown;
export type ResponseHook<T> = (state: HTTPResponse<T>) => unknown;

export interface HTTPRetryContext {
  error: unknown;
  attempt: number;
  request: HTTPRequest<unknown>;
  response?: HTTPResponse<unknown>;
}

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

export interface HTTPRetryOptions {
  attempts: number;
  /**
   * Base delay in milliseconds (see `backoff`), or a function returning the
   * exact delay for a given attempt (in which case `backoff` is ignored).
   */
  delay?: number | ((attempt: number) => number | Promise<number>);
  /**
   * Growth strategy applied to a numeric (or default) `delay`. Defaults to `linear`.
   */
  backoff?: HTTPRetryBackoff;
  retryOn?: HTTPRetryPredicate;
}

export interface HTTPPollContext {
  /** 1-based number of the request that produced the response being evaluated. */
  attempt: number;
  /** Milliseconds elapsed since polling started. */
  elapsedMs: number;
}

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
   */
  timeout?: Duration;
  /**
   * Maximum number of requests to send. At least one of `timeout` / `attempts`
   * is required.
   */
  attempts?: number;
  /**
   * HTTP method to poll with. Defaults to `GET`.
   */
  method?: HTTPMethod;
  /**
   * Extra transport options for each request.
   */
  requestOptions?: HTTPAdditionalOptions<unknown>;
}

/**
 * What {@link HTTP.poll} takes on a request whose response type is known: the same options, with `until` given that
 * response type (the union `.returns({ ... })` describes) instead of `HTTPResponse<TResponse>`.
 */
export type HTTPPollOptionsOf<TResult> = Omit<HTTPPollOptions, "until"> & {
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
