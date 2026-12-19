import type { HTTPRequest } from "./http-request";
import type { HttpSpec, HttpSpecMatch } from "./spec";

/**
 * The operation the spec names for this request, from its method and its path relative to the
 * client's base URL. The path is only used to match: it is never written to a record. A spec that
 * throws is treated as having no match, so recording never fails a call.
 */
export function matchOperation(
  spec: HttpSpec | undefined,
  method: string,
  request: HTTPRequest<unknown>
): HttpSpecMatch | undefined {
  if (!spec) {
    return undefined;
  }
  const path = requestPathname(request);
  try {
    return spec.match(method, path);
  } catch {
    return undefined;
  }
}

/**
 * The path the request URL has: the route segments, joined and normalised the way a URL is (dot segments resolved,
 * `\` read as `/`, a `?` or `#` written as `%3F` or `%23`), so a matcher sees the request that was sent. The base URL's
 * own path is not part of it.
 */
export function requestPathname(request: HTTPRequest<unknown>): string {
  const literalPathStart = request.literalPathStart !== undefined && request.literalPathStart < request.route.length
    ? request.literalPathStart
    : undefined;
  const route = literalPathStart === undefined ? request.route : request.route.slice(0, literalPathStart);
  const segments = route.flatMap((segment) => String(segment).split("/")).filter((part) => part.length > 0);
  const url = new URL("http://localhost");
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const literalPath = literalPathStart === undefined ? undefined : `/${request.route.slice(literalPathStart).join("/")}`;
  url.pathname = literalPath === undefined ? prefix || "/" : `${prefix}${literalPath.startsWith("/") ? literalPath : `/${literalPath}`}`;
  return url.pathname;
}
