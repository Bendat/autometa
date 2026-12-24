import { isTextMediaType } from "../model/text-type.js";
import type { Attachment } from "../model/types.js";

/**
 * The text of an attachment. A text-typed body written as base64 (`attach(buffer, "application/json")`)
 * is decoded as UTF-8; a binary one, or bytes that are not UTF-8, stay as they are for the image and
 * download handling.
 */
export const textOf = (attachment: Attachment): string => {
  if (!attachment.base64 || !isTextMediaType(attachment.mediaType)) {
    return attachment.body;
  }
  try {
    const binary = atob(attachment.body);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return attachment.body;
  }
};

/** One redirect an HTTP exchange followed, as `@autometa/http` records it in the exchange record. */
export interface RedirectHop {
  readonly status: number;
  readonly url: string;
  readonly location?: string;
}

/** `1 redirect`, `2 redirects`; `undefined` for none. */
export const redirectCount = (hops: readonly unknown[]): string | undefined =>
  hops.length === 0
    ? undefined
    : `${hops.length} ${hops.length === 1 ? "redirect" : "redirects"}`;

/**
 * Where a hop went: its `Location` resolved against the URL that was asked. A query string is carried over as written,
 * not re-encoded, so a masked value stays readable. `undefined` for a hop that named none.
 */
export const hopTarget = (hop: RedirectHop): string | undefined => {
  const { location, url } = hop;
  if (location === undefined) {
    return undefined;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(location)) {
    return location;
  }
  const at = location.search(/[?#]/);
  const path = at === -1 ? location : location.slice(0, at);
  const rest = at === -1 ? "" : location.slice(at);
  try {
    const base = new URL(url);
    const resolved =
      path === "" ? `${base.origin}${base.pathname}` : new URL(path, base).href;
    return `${resolved}${rest}`;
  } catch {
    return location;
  }
};

/** A loop, not `/\n+$/`: the pattern retries at every newline of a run, so its time grows with the square of the run. */
export const withoutTrailingNewlines = (text: string): string => {
  let end = text.length;
  while (end > 0 && text[end - 1] === "\n") {
    end -= 1;
  }
  return text.slice(0, end);
};
