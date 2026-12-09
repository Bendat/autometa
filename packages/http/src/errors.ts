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
  /** Masks the text of an error message, such as a cause's message that might repeat a secret. */
  text?(text: string): string;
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

/**
 * A request that did not get a response: the connection was refused, the host did not resolve, the request was aborted
 * or timed out, and so on. The message names the method, the URL and the reason, for example
 * `GET https://api.example.com/jobs failed: connect ECONNREFUSED`. The URL is masked as the request this error holds is,
 * and its userinfo (`user:pass@`) is never shown. The original error is the `cause`.
 */
export class HTTPTransportError extends HTTPError {
  /** The method the request was sent with. */
  readonly method: string;
  /** The URL the request went to, as the message shows it: secrets masked, userinfo removed. */
  readonly url: string;

  constructor(request: HTTPRequest<unknown>, cause: unknown) {
    const view = errorView();
    const shown = view ? view.request(request) : request;
    const method = shown.method ?? "GET";
    const url = withoutUserinfo(shown.fullUrl);
    const reason = transportReason(cause, view?.text ?? ((text: string) => text));
    super(`${method} ${url} failed: ${reason}`, request, undefined, cause);
    this.name = "HTTPTransportError";
    this.method = method;
    this.url = url;
  }
}

/**
 * Text with the `user:pass@` of every URL in it cut out, so the rest is as it was. A cause's own message can carry the URL
 * (fetch's "includes credentials: http://user:pass@host/..."), and the userinfo is never shown.
 */
function withoutUserinfo(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/?#]*@/gi, "$1");
}

/** A property of an error or any value, when it is a string. A DOMException's `code` is a number, so it is not one. */
function stringProp(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const found = (value as Record<string, unknown>)[key];
  return typeof found === "string" && found.length > 0 ? found : undefined;
}

/** The error and the errors it wraps, outermost first. Bounded, so a cause that loops ends. */
function causeChain(cause: unknown): unknown[] {
  const links: unknown[] = [];
  let current: unknown = cause;
  while (current !== undefined && current !== null && links.length < 6) {
    links.push(current);
    if (typeof current !== "object") break;
    current = (current as { cause?: unknown }).cause;
  }
  return links;
}

/**
 * Why a request did not complete, from the error the transport threw. A system error wins: its code, with its syscall
 * and host when it has them (`connect ECONNREFUSED`, `getaddrinfo ENOTFOUND example.invalid`). Then an abort (its own
 * message when it has a distinct one, such as a timeout's, else "the request was aborted"). Then the innermost message.
 * Else "the request did not complete".
 */
function transportReason(cause: unknown, mask: (text: string) => string): string {
  const links = causeChain(cause);
  const syscall = links.map((link) => stringProp(link, "syscall")).find((found) => found !== undefined);
  for (const link of links) {
    const code = stringProp(link, "code");
    if (code !== undefined && /^[A-Z][A-Z0-9_]*$/.test(code)) {
      const call = stringProp(link, "syscall") ?? syscall;
      const host = stringProp(link, "hostname");
      return mask([call, code, host].filter((part) => part !== undefined).join(" "));
    }
  }
  for (const link of links) {
    if (stringProp(link, "name") === "AbortError") {
      const message = stringProp(link, "message");
      return message !== undefined && !/aborted\.?$/i.test(message) ? mask(withoutUserinfo(message)) : "the request was aborted";
    }
  }
  for (const link of links.slice().reverse()) {
    const message = typeof link === "string" ? (link.length > 0 ? link : undefined) : stringProp(link, "message");
    if (message !== undefined) return mask(withoutUserinfo(message));
  }
  return "the request did not complete";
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
