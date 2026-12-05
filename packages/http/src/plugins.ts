import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";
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
}

export interface HTTPRequestContext<TOptions = HTTPAdditionalOptions> {
  request: HTTPRequest<unknown>;
  options: HTTPAdditionalOptions<TOptions>;
  /** Set by the client; absent when a caller builds a context by hand. */
  exchange?: HTTPExchangeInfo;
}

/**
 * What a plugin learns when a response's body has been read and parsed: before any `onReceive`
 * hook and before schema validation, so it sees the body as the server sent it.
 */
export interface HTTPParsedContext<TOptions = HTTPAdditionalOptions> {
  request: HTTPRequest<unknown>;
  /** `data` is the parsed body (JSON turned into objects). Treat it as read-only. */
  response: HTTPResponse<unknown>;
  options: HTTPAdditionalOptions<TOptions>;
  exchange?: HTTPExchangeInfo;
}

export interface HTTPResponseContext<
  TResponse = unknown,
  TOptions = HTTPAdditionalOptions
> {
  request: HTTPRequest<unknown>;
  response: HTTPResponse<TResponse>;
  options: HTTPAdditionalOptions<TOptions>;
  exchange?: HTTPExchangeInfo;
}

export interface HTTPErrorContext<TOptions = HTTPAdditionalOptions> {
  request: HTTPRequest<unknown>;
  options: HTTPAdditionalOptions<TOptions>;
  error: unknown;
  exchange?: HTTPExchangeInfo;
}

/**
 * What a plugin learns when a call is over: after the last attempt and every `onResponse` or
 * `onError`, whatever the outcome. Called once per call.
 */
export interface HTTPSettledContext<TOptions = HTTPAdditionalOptions> {
  /** The last attempt's request. */
  request: HTTPRequest<unknown>;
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
}

export interface HTTPPlugin {
  name?: string;
  onRequest?(context: HTTPRequestContext): Promise<void> | void;
  /**
   * Called for each attempt that gets a response, right after its body is parsed and before
   * `onReceive` hooks and schema validation (also for a 5xx that `throwOnServerError` is about to
   * throw). Not called for streamed responses. A plugin that throws here fails the attempt.
   */
  onParsed?(context: HTTPParsedContext): Promise<void> | void;
  onResponse?(context: HTTPResponseContext): Promise<void> | void;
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

export type HTTPLogSink = (event: HTTPLogEvent) => void | Promise<void>;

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
