import { AutomationError } from "@autometa/errors";
import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";

/**
 * Where a package that knows about secrets (the suite tree's `httpClient`) installs how an error holds its request and
 * response: on `globalThis` under a registered symbol, so it applies to every copy of this package. Without one, an
 * error holds the request and the response as they were.
 */
const ERROR_VIEW = Symbol.for("@autometa/http/error-view");

interface ErrorView {
  request(request: HTTPRequest<unknown>): HTTPRequest<unknown>;
  response(response: HTTPResponse<unknown>): HTTPResponse<unknown>;
  cause?(cause: unknown): unknown;
}

export const errorView = () => (globalThis as unknown as Record<symbol, ErrorView | undefined>)[ERROR_VIEW];

export class HTTPError extends AutomationError {
  readonly request: HTTPRequest<unknown>;
  readonly response: HTTPResponse<unknown> | undefined;
  readonly originalError: unknown;

  constructor(
    message: string,
    request: HTTPRequest<unknown>,
    response?: HTTPResponse<unknown>,
    cause?: unknown
  ) {
    super(message, {
      cause: cause instanceof Error ? cause : undefined,
    });
    const view = errorView();
    this.request = view ? view.request(request) : request;
    this.response = response && view ? view.response(response) : response;
    this.originalError = view?.cause ? view.cause(cause) : cause;
    this.name = this.constructor.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class HTTPTransportError extends HTTPError {
  constructor(request: HTTPRequest<unknown>, cause: unknown) {
    super("Failed to execute HTTP request", request, undefined, cause);
    this.name = "HTTPTransportError";
  }
}

export class HTTPSchemaValidationError extends HTTPError {
  constructor(
    request: HTTPRequest<unknown>,
    response: HTTPResponse<unknown>,
    cause: unknown
  ) {
    super("Response schema validation failed", request, response, cause);
    this.name = "HTTPSchemaValidationError";
  }
}

export class HTTPServerError extends HTTPError {
  constructor(request: HTTPRequest<unknown>, response: HTTPResponse<unknown>) {
    super(`Server responded with status ${response.status}`, request, response);
    this.name = "HTTPServerError";
  }
}

/**
 * Thrown by {@link HTTP.poll} when the `until` predicate never passed within the
 * configured `timeout` / `attempts`. The last response received is available as
 * {@link HTTPPollTimeoutError.response}.
 */
export class HTTPPollTimeoutError extends HTTPError {
  readonly attempts: number;
  readonly elapsedMs: number;
  readonly reason: "timeout" | "attempts";

  constructor(
    request: HTTPRequest<unknown>,
    response: HTTPResponse<unknown>,
    details: {
      attempts: number;
      elapsedMs: number;
      reason: "timeout" | "attempts";
    }
  ) {
    const budget =
      details.reason === "timeout"
        ? "the timeout was reached"
        : "the maximum number of attempts was reached";
    super(
      `Polling condition was not met after ${details.attempts} attempt(s) over ${details.elapsedMs}ms: ${budget}. ` +
        `Last response status: ${response.status}`,
      request,
      response
    );
    this.name = "HTTPPollTimeoutError";
    this.attempts = details.attempts;
    this.elapsedMs = details.elapsedMs;
    this.reason = details.reason;
  }
}

/**
 * Thrown by `res.expect(...)` when a response's status is not the one expected: a precondition that fails the step at
 * once (decision D-28 item 3), whatever the assertions around it do. The message has the method, the URL and the status,
 * with the URL masked as the request this error holds is (`.secret()` values never appear); the request and the response
 * are attached for the failure output.
 */
export class HTTPStatusError extends HTTPError {
  readonly code = "AM4103";
  /** What was expected, as written: `200`, `"2xx"`, `"Created"`, `"<500"`. */
  readonly expected: string;
  /** The status the response had. */
  readonly status: number;

  constructor(request: HTTPRequest<unknown>, response: HTTPResponse<unknown, number>, expected: string) {
    const view = errorView();
    const shown = view ? view.request(request) : request;
    const reason = response.statusText.trim();
    super(
      `AM4103: ${shown.method ?? "GET"} ${shown.fullUrl} responded ${response.status}${reason ? ` (${reason})` : ""}; expected ${expected}.`,
      request,
      response as HTTPResponse<unknown>
    );
    this.name = "HTTPStatusError";
    this.expected = expected;
    this.status = response.status;
  }
}
