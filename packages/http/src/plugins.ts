import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";
import type { HttpExchangeTrace } from "./ledger/record";
import type { HttpSpec } from "./spec";
import type { HTTPAdditionalOptions } from "./types";

/**
 * Which call and which attempt a plugin callback belongs to. A retry policy sends the same call
 * again with a new request object and new options, so nothing else ties the attempts together.
 */
export interface HTTPExchangeInfo {
  /**
   * Opaque, and the same for every attempt of one call (`http.get()` and the retries it makes).
   * Use it as a `WeakMap` key to keep state across attempts.
   */
  readonly key: object;
  /** 1-based: `1` for the first request, `2` for the first retry. */
  readonly attempt: number;
  /** The OpenAPI spec the client was given (`HTTP.create({ spec })`, `withSpec`), when it has one. */
  readonly spec?: HttpSpec;
  /**
   * Where this attempt is in its trace, when the request is traced (`tracing: true`, or the config's
   * `tracing.propagate`): the ids of the `traceparent` it carries.
   */
  readonly trace?: HTTPRequestTrace;
}

/** The trace ids one request carries. */
export interface HTTPRequestTrace {
  /** 32 hex digits, shared by every request of one attempt of a scenario. */
  readonly traceId: string;
  /** 16 hex digits, this request's own: the server's spans name it as their parent. */
  readonly spanId: string;
  /** The sampled flag: whether the services are asked to record the request. */
  readonly sampled: boolean;
}

/** The trace of a whole call: every attempt it sent. The ledger records it as it is. */
export type HTTPCallTrace = HttpExchangeTrace;

/** What a plugin's `onRequest` is given, before an attempt is sent. Changing it changes what is sent. */
export interface HTTPRequestContext<TOptions = HTTPAdditionalOptions> {
  /** The request about to be sent. */
  request: HTTPRequest<unknown>;
  /** The transport options for this attempt. */
  options: HTTPAdditionalOptions<TOptions>;
  /** Set by the client; absent when a caller builds a context by hand. */
  exchange?: HTTPExchangeInfo;
}

/**
 * What a plugin learns when a response's body has been read and parsed: before any `onReceive`
 * hook and before schema validation, so it sees the body as the server sent it.
 */
export interface HTTPParsedContext<TOptions = HTTPAdditionalOptions> {
  /** The request of this attempt. */
  request: HTTPRequest<unknown>;
  /** `data` is the parsed body (JSON turned into objects). Treat it as read-only. */
  response: HTTPResponse<unknown>;
  /** The transport options of this attempt. */
  options: HTTPAdditionalOptions<TOptions>;
  /** Which call and attempt this is; set by the client. */
  exchange?: HTTPExchangeInfo;
}

/** What a plugin's `onResponse` is given: an attempt that got a response and passed validation. */
export interface HTTPResponseContext<
  TResponse = unknown,
  TOptions = HTTPAdditionalOptions
> {
  /** The request of this attempt. */
  request: HTTPRequest<unknown>;
  /** The response, after schema validation. */
  response: HTTPResponse<TResponse>;
  /** The transport options of this attempt. */
  options: HTTPAdditionalOptions<TOptions>;
  /** Which call and attempt this is; set by the client. */
  exchange?: HTTPExchangeInfo;
}

/** What a plugin's `onError` is given when a call fails with no retry left to make. */
export interface HTTPErrorContext<TOptions = HTTPAdditionalOptions> {
  /** The request of the failed attempt. */
  request: HTTPRequest<unknown>;
  /** The transport options of the failed attempt. */
  options: HTTPAdditionalOptions<TOptions>;
  /** What the caller receives. */
  error: unknown;
  /** Which call and attempt this is; set by the client. */
  exchange?: HTTPExchangeInfo;
}

/**
 * What a plugin learns when a call is over: after the last attempt and every `onResponse` or
 * `onError`, whatever the outcome. Called once per call.
 */
export interface HTTPSettledContext<TOptions = HTTPAdditionalOptions> {
  /** The last attempt's request. */
  request: HTTPRequest<unknown>;
  /** The transport options of the last attempt. */
  options: HTTPAdditionalOptions<TOptions>;
  /** `attempt` is the number of requests the call sent. */
  exchange: HTTPExchangeInfo;
  /**
   * The response the call ended with, when one arrived. Present on success, and also on a failure
   * that happened after the response did: a 5xx with `throwOnServerError`, a body that failed
   * schema validation, an `onReceive` hook that threw.
   */
  response?: HTTPResponse<unknown>;
  /** Present when the call failed, with the error the caller receives. */
  error?: unknown;
  /** The trace of the call, when its requests carried one. */
  trace?: HTTPCallTrace;
}

/**
 * Callbacks a client runs around its requests; all are optional and may be async. They are awaited one at a time:
 * shared ones (`create`, `use`) before those added with `plugin()`, each group in the order added.
 */
export interface HTTPPlugin {
  /** A label for the plugin. */
  name?: string;
  /** Called before each attempt is sent, retries included; a plugin that throws fails the attempt. */
  onRequest?(context: HTTPRequestContext): Promise<void> | void;
  /**
   * Called for each attempt that gets a response, right after its body is parsed and before
   * `onReceive` hooks and schema validation (also for a 5xx that `throwOnServerError` is about to
   * throw). Not called for streamed responses. A plugin that throws here fails the attempt.
   */
  onParsed?(context: HTTPParsedContext): Promise<void> | void;
  /** Called for an attempt that got a response and passed validation. */
  onResponse?(context: HTTPResponseContext): Promise<void> | void;
  /** Called when the call fails; not for an attempt that is retried. */
  onError?(context: HTTPErrorContext): Promise<void> | void;
  /**
   * Called once when the call is over, after the last attempt: with the response, or with the error
   * (and the response too, when one arrived before the failure). Unlike `onResponse` and `onError`,
   * it does not fire for an attempt that is about to be retried, and it fires when a later plugin's
   * `onResponse` throws, so it is the place to record a call as a whole. However the call ends, it
   * fires once for a call whose request plugins started: also when a retry cannot start (the caller
   * cancelled during the backoff, a header factory or a `delay` or `retryOn` callback failed), with
   * the attempts actually sent and the last response that arrived.
   */
  onSettled?(context: HTTPSettledContext): Promise<void> | void;
}

/**
 * An event {@link createLoggingPlugin} gives its sink: a request, a response or an error, with a `timestamp` in epoch
 * milliseconds.
 */
export type HTTPLogEvent =
  | {
      type: "request";
      timestamp: number;
      request: HTTPRequest<unknown>;
      options: HTTPAdditionalOptions<Record<string, unknown>>;
    }
  | {
      type: "response";
      timestamp: number;
      request: HTTPRequest<unknown>;
      response: HTTPResponse<unknown>;
      options: HTTPAdditionalOptions<Record<string, unknown>>;
    }
  | {
      type: "error";
      timestamp: number;
      request: HTTPRequest<unknown>;
      error: unknown;
      options: HTTPAdditionalOptions<Record<string, unknown>>;
    };

/** Receives each {@link HTTPLogEvent}; the client waits for a returned promise. */
export type HTTPLogSink = (event: HTTPLogEvent) => void | Promise<void>;

/**
 * A plugin that reports each attempt's request, each response and each final error to `sink`. Values are not masked:
 * what the sink writes is up to it.
 *
 * @example
 * ```ts
 * import { HTTP, createLoggingPlugin } from "@autometa/http";
 * declare const http: HTTP;
 *
 * const logged = http.plugin(createLoggingPlugin((event) => console.log(event.type, event.request.method)));
 * ```
 */
export function createLoggingPlugin(sink: HTTPLogSink): HTTPPlugin {
  return {
    name: "http-logging",
    async onRequest(context) {
      await sink({
        type: "request",
        timestamp: Date.now(),
        request: context.request,
        options: context.options,
      });
    },
    async onResponse(context) {
      await sink({
        type: "response",
        timestamp: Date.now(),
        request: context.request,
        response: context.response,
        options: context.options,
      });
    },
    async onError(context) {
      await sink({
        type: "error",
        timestamp: Date.now(),
        request: context.request,
        error: context.error,
        options: context.options,
      });
    },
  } satisfies HTTPPlugin;
}
