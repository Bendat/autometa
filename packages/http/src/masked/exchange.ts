import { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import { MASK, Masking, maskQueryText, maskingFor } from "../masking";
import type { RedirectHop } from "../redirects";
import { shownRequest } from "./message-view";
import { bytesAsText, maskBody, maskDeep, maskHeaderValue, maskUrl } from "./redaction";
import { redact } from "./value-redaction";

/** The request and response an error holds, masked: copies, and only when there is something to mask. */

const maskHeaders = (headers: Record<string, string>, masking: Masking): Record<string, string> => {
  let copy: Record<string, string> | undefined;
  for (const [name, value] of Object.entries(headers)) {
    const masked = typeof value === "string" ? maskHeaderValue(name, value, masking) : value;
    if (masked !== value) {
      copy ??= { ...headers };
      copy[name] = masked;
    }
  }
  return copy ?? headers;
};

/** The query parameters of a request with the value of each one a mask names replaced; the parameters themselves when none is. */
const maskParams = (params: HTTPRequest["params"], masking: Masking): HTTPRequest["params"] => {
  let copy: HTTPRequest["params"] | undefined;
  for (const name of Object.keys(params)) {
    if (masking.query(name) === "masked") {
      copy ??= { ...params };
      copy[name] = MASK;
    }
  }
  return copy ?? params;
};

/** An object as the JSON it is sent as; `undefined` for text, bytes and anything JSON cannot write. */
export const sentForm = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null || bytesAsText(value) !== undefined || ArrayBuffer.isView(value)) {
    return undefined;
  }
  try {
    const written = JSON.stringify(value) as string | undefined;
    return written === undefined ? undefined : (JSON.parse(written) as unknown);
  } catch {
    return undefined;
  }
};

/**
 * A class instance is masked as the JSON it is sent as, so a field a mask names does not show because its holder has a
 * prototype; `held`, the value already masked, when that hides nothing more.
 */
const asSentMasked = (value: unknown, held: unknown, masking: Masking): unknown => {
  const sent = sentForm(value);
  if (sent === undefined) {
    return held;
  }
  const masked = maskBody(sent, masking);
  return masked === sent ? held : masked;
};

/** The request with its secrets masked (headers, URL parts, body and message), or the request itself when it holds none. */
export function maskRequest<T>(request: HTTPRequest<T>): HTTPRequest<T> {
  const masking = maskingFor(request);
  const shown = shownRequest(request, masking);
  const headers = maskHeaders(shown.headers, masking);
  const named = maskParams(request.params, masking);
  const params = maskDeep(named) as HTTPRequest["params"];
  const route = maskDeep(request.route.map((segment) => maskQueryText(String(segment), masking))) as string[];
  const baseUrl = request.baseUrl === undefined ? undefined : maskUrl(request.baseUrl, masking);
  const template = request.template === undefined ? undefined : redact(request.template);
  const data = asSentMasked(request.data, maskDeep(shown.data), masking) as T | undefined;
  const sameRoute = route.length === request.route.length && route.every((segment, at) => segment === request.route[at]);
  if (
    headers === request.headers &&
    params === request.params &&
    sameRoute &&
    baseUrl === request.baseUrl &&
    template === request.template &&
    data === request.data &&
    shown.message === request.message
  ) {
    return request;
  }
  const copy = HTTPRequest.derive(request);
  copy.headers = headers;
  copy.params = params;
  copy.route = route;
  copy.baseUrl = baseUrl;
  if (template !== undefined) copy.template = template;
  // The route as written before `.path({ ... })` filled it is printed with the request too.
  if (copy.pathTemplate) copy.pathTemplate = maskDeep(copy.pathTemplate) as string[];
  copy.data = data;
  if (shown.message !== undefined) copy.message = shown.message;
  // The copy holds no envelope: it is masked already, and nothing writes it again.
  delete copy.delivery;
  if (named !== request.params || !sameRoute || baseUrl !== request.baseUrl) {
    // The masked parameters would be percent-encoded in the URL (`%E2%80%B9masked%E2%80%BA`): the URL this copy shows is the
    // real one with its secrets and masked values written as text.
    Object.defineProperty(copy, "fullUrl", { get: () => maskUrl(request.fullUrl, masking), configurable: true });
  }
  return copy;
}

const maskHops = (hops: readonly RedirectHop[], masking: Masking): readonly RedirectHop[] => {
  let changed = false;
  const masked = hops.map((hop) => {
    const url = maskUrl(hop.url, masking);
    const location = hop.location === undefined ? undefined : maskUrl(hop.location, masking);
    if (url === hop.url && location === hop.location) {
      return hop;
    }
    changed = true;
    return { status: hop.status, url, ...(location !== undefined ? { location } : {}) };
  });
  return changed ? masked : hops;
};

/** The response with its secrets masked (headers, body, redirects and the request it answers), or the response itself. */
export function maskResponse<T>(response: HTTPResponse<T>): HTTPResponse<T> {
  const masking = maskingFor(response.request);
  const headers = maskHeaders(response.headers, masking);
  const data = asSentMasked(response.data, maskBody(response.data, masking), masking) as T;
  const redirects = maskHops(response.redirects ?? [], masking);
  const request = response.request ? maskRequest(response.request) : response.request;
  if (headers === response.headers && data === response.data && request === response.request && redirects === response.redirects) {
    return response;
  }
  const copy = HTTPResponse.fromRaw(response);
  copy.headers = headers;
  copy.data = data;
  copy.request = request;
  copy.redirects = redirects;
  return copy;
}
