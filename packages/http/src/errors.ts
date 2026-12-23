import { AutomationError, sharedState, type SharedState } from "@autometa/errors";
import type { HTTPRequest } from "./http-request";
import type { HTTPResponse } from "./http-response";

/**
 * Where a package that knows about secrets (the suite tree's `httpClient`) installs how an error holds its request and
 * response: as shared state (D-114), so it applies to every copy of this package. Without one, an error holds the
 * request and the response as they were.
 */
interface ErrorView {
  request(request: HTTPRequest<unknown>): HTTPRequest<unknown>;
  response(response: HTTPResponse<unknown>): HTTPResponse<unknown>;
  cause?(cause: unknown): unknown;
  /** Masks the text of an error message, such as a cause's message that might repeat a secret. */
  text?(text: string): string;
}

/** The view of the error view state, for the runner that installs it. */
// Annotated, so the declaration names the type from `@autometa/errors` rather than a path into its source.
export const errorViewState: SharedState<ErrorView> = sharedState<ErrorView>("@autometa/http/error-view", 1, "@autometa/http");

export const errorView = (): ErrorView | undefined => errorViewState.read();

/**
 * The base class of the client's request and response failures: it holds the request and, when one arrived, the
 * response.
 *
 * Once `httpClient(...)` (from `@autometa/http/runner`) has built a client in the process, the request and response
 * held are copies with secrets masked; otherwise they are as they were.
 */
export class HTTPError extends AutomationError {
  /** The request that failed. */
  readonly request: HTTPRequest<unknown>;
  /** The response, when one arrived before the failure. */
  readonly response: HTTPResponse<unknown> | undefined;
  /** What caused the failure, as it was thrown (masked when an error view is installed). */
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
    this.name = "HTTPError";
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
    // Formatting the message must never stop the error being built: a malformed URL makes `fullUrl` throw, and the
    // error that replaced the transport's own failure would be one callers cannot catch as this class.
    const view = errorView();
    const method = request.method ?? "GET";
    const url = displayUrl(request, view);
    const reason = describeReason(cause, view?.text ?? identity);
    super(`${method} ${url} failed: ${reason}`, request, undefined, cause);
    this.name = "HTTPTransportError";
    this.method = method;
    this.url = url;
  }
}

const identity = (text: string) => text;

/**
 * The URL as the message shows it: the masked request's full URL without userinfo. When that cannot be built (a malformed
 * base URL), the base and the route joined as text, masked the same way; when even the masking fails, `<invalid URL>`, so
 * nothing unmasked is shown.
 */
function displayUrl(request: HTTPRequest<unknown>, view: ErrorView | undefined): string {
  try {
    const shown = view ? view.request(request) : request;
    return withoutUserinfo(shown.fullUrl);
  } catch {
    try {
      const shown = view ? view.request(request) : request;
      const base = trimSlashes(shown.baseUrl ?? "");
      const path = shown.route.map((segment) => trimSlashes(String(segment))).filter((part) => part.length > 0);
      const joined = [base, ...path].filter((part) => part.length > 0).join("/");
      return withoutUserinfo(view?.text ? view.text(joined) : joined);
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

/** Leading and trailing `/` removed, by index rather than a regex, so a long run of slashes costs linear time. */
function trimSlashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === SLASH) start++;
  while (end > start && text.charCodeAt(end - 1) === SLASH) end--;
  return text.slice(start, end);
}

/**
 * Text with the `user:pass@` of every URL in it cut out, so the rest is as it was. A cause's own message can carry the URL
 * (fetch's "includes credentials: http://user:pass@host/..."), and the userinfo is never shown.
 */
function withoutUserinfo(text: string): string {
  let out = "";
  let copied = 0;
  let at = text.indexOf("://");
  while (at !== -1) {
    const authority = at + 3;
    if (!hasSchemeBefore(text, at)) {
      at = text.indexOf("://", authority);
      continue;
    }
    // The authority runs to the first `/`, `?`, `#` or whitespace (or the end). Its last `@` ends the userinfo.
    let end = authority;
    let lastAt = -1;
    while (end < text.length && !isAuthorityEnd(text.charCodeAt(end))) {
      if (text.charCodeAt(end) === AT) lastAt = end;
      end++;
    }
    if (lastAt !== -1) {
      out += text.slice(copied, authority);
      copied = lastAt + 1;
    }
    // The authority holds no `/`, so no `://` starts inside it: the search resumes at its end.
    at = text.indexOf("://", end);
  }
  return out + text.slice(copied);
}

const SLASH = 47;
const AT = 64;
/** The longest scheme looked for before a `://`: a bound, so the scan back is constant per match. */
const MAX_SCHEME = 32;

function isAuthorityEnd(code: number): boolean {
  return code === SLASH || code === 63 /* ? */ || code === 35 /* # */ || code <= 32;
}

/** Whether the characters before `at` are a scheme (a letter, then letters, digits, `+`, `.` or `-`). */
function hasSchemeBefore(text: string, at: number): boolean {
  let start = at;
  while (start > 0 && at - start < MAX_SCHEME && isSchemeChar(text.charCodeAt(start - 1))) start--;
  return start < at && isLetter(text.charCodeAt(start));
}

function isLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isSchemeChar(code: number): boolean {
  return isLetter(code) || (code >= 48 && code <= 57) || code === 43 || code === 46 || code === 45;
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
    const view = errorView();
    const shown = view ? view.request(request) : request;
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
