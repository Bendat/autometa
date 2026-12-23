import { AutomationError } from "@autometa/errors";
import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";
import { heldMessage, heldRequest, heldResponse, scrubberFor } from "./masked/held";
import { maskUrl } from "./masked/redaction";
import { maskingFor, withoutUserinfo } from "./masking";

/**
 * The base class of the client's request and response failures: it holds the request and, when one arrived, the
 * response.
 *
 * An error is printed and logged, so nothing on it carries a secret. The request and response held are copies, masked
 * by name (the built-in credential headers and signed-URL parameters, the config's `reporting.mask`, and every `mask`
 * of the client and the request), with no `user:pass@` in a URL, and, once `@autometa/http/runner` is loaded, with the
 * env's declared secrets masked by value. A cause that repeats one of them is held as a masked copy. What was sent, and
 * a response the call returned, are untouched.
 */
export class HTTPError extends AutomationError {
  /** The request that failed, masked. */
  readonly request: HTTPRequest<unknown>;
  /** The response, masked, when one arrived before the failure. */
  readonly response: HTTPResponse<unknown> | undefined;
  /**
   * What caused the failure: as it was thrown when it holds no secret, and otherwise a masked copy (an `Error` with its
   * name, message, stack, system codes and causes, and no other member).
   */
  readonly originalError: unknown;

  constructor(
    message: string,
    request: HTTPRequest<unknown>,
    response?: HTTPResponse<unknown>,
    cause?: unknown
  ) {
    const held = cause === undefined ? undefined : scrubberFor(request, response).cause(cause);
    super(heldMessage(message, request), {
      cause: held instanceof Error ? held : undefined,
    });
    this.request = heldRequest(request);
    this.response = response && heldResponse(response);
    this.originalError = held;
    this.name = "HTTPError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * A request that did not get a response: the connection was refused, the host did not resolve, the request was aborted
 * or timed out, and so on. The message names the method, the URL and the reason, for example
 * `GET https://api.example.com/jobs failed: connect ECONNREFUSED`. The URL is masked as the request this error holds is,
 * and its userinfo (`user:pass@`) is never shown. The original error is the `cause` (masked when it holds a secret).
 */
export class HTTPTransportError extends HTTPError {
  /** The method the request was sent with. */
  readonly method: string;
  /** The URL the request went to, as the message shows it: secrets masked, userinfo removed. */
  readonly url: string;

  constructor(request: HTTPRequest<unknown>, cause: unknown) {
    // Formatting the message must never stop the error being built: a malformed URL makes `fullUrl` throw, and the
    // error that replaced the transport's own failure would be one callers cannot catch as this class.
    const method = request.method ?? "GET";
    const url = displayUrl(request);
    const reason = describeReason(cause, scrubberFor(request).text);
    super(`${method} ${url} failed: ${reason}`, request, undefined, cause);
    this.name = "HTTPTransportError";
    this.method = method;
    this.url = url;
  }
}

/**
 * The URL as the message shows it: the masked request's full URL, which has no userinfo. When that cannot be built (a
 * malformed base URL), the base and the route joined as text, masked the same way; when even the masking fails,
 * `<invalid URL>`, so nothing unmasked is shown.
 */
function displayUrl(request: HTTPRequest<unknown>): string {
  try {
    return withoutUserinfo(heldRequest(request).fullUrl);
  } catch {
    try {
      const shown = heldRequest(request);
      const base = trimSlashes(shown.baseUrl ?? "");
      const path = shown.route.map((segment) => trimSlashes(String(segment))).filter((part) => part.length > 0);
      const joined = [base, ...path].filter((part) => part.length > 0).join("/");
      return maskUrl(joined, maskingFor(request));
    } catch {
      return "<invalid URL>";
    }
  }
}

/** The reason, or "the request did not complete" if working it out fails: the message is best effort. */
function describeReason(cause: unknown, mask: (text: string) => string): string {
  try {
    return transportReason(cause, mask);
  } catch {
    return "the request did not complete";
  }
}

const SLASH = 47;

/** Leading and trailing `/` removed, by index rather than a regex, so a long run of slashes costs linear time. */
function trimSlashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === SLASH) start++;
  while (end > start && text.charCodeAt(end - 1) === SLASH) end--;
  return text.slice(start, end);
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
    // A system code (`ECONNREFUSED`). An Autometa diagnostic (`AM4113`) says more in its message, which is used below.
    if (code !== undefined && /^[A-Z][A-Z0-9_]*$/.test(code) && !/^AM\d{4}$/.test(code)) {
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

/** A response body that did not match the schema registered for its status; `cause` says why. */
export class HTTPSchemaValidationError extends HTTPError {
  /**
   * `note` adds what the schema's own message cannot say, such as that the body was not JSON at all (D-163). It follows
   * the first line of the message.
   */
  constructor(
    request: HTTPRequest<unknown>,
    response: HTTPResponse<unknown>,
    cause: unknown,
    note?: string
  ) {
    super(note ? `Response schema validation failed. ${note}` : "Response schema validation failed", request, response, cause);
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
  /** How many requests the poll sent. */
  readonly attempts: number;
  /** Milliseconds from the start of the poll to its failure. */
  readonly elapsedMs: number;
  /** Which budget ran out: `timeout` or `attempts`. */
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
 * are attached for the failure output. It is a failure, not a diagnostic (D-115): it has no code and no exit code.
 */
export class HTTPStatusError extends HTTPError {
  /** What was expected, as written: `200`, `"2xx"`, `"Created"`, `"<500"`. */
  readonly expected: string;
  /** The status the response had. */
  readonly status: number;

  constructor(request: HTTPRequest<unknown>, response: HTTPResponse<unknown, number>, expected: string) {
    const shown = heldRequest(request);
    const reason = response.statusText.trim();
    super(
      `${shown.method ?? "GET"} ${shown.fullUrl} responded ${response.status}${reason ? ` (${reason})` : ""}; expected ${expected}.`,
      request,
      response as HTTPResponse<unknown>
    );
    this.name = "HTTPStatusError";
    this.expected = expected;
    this.status = response.status;
  }
}
