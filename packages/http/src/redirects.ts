import { HTTPBuilderError } from "./builder-errors";

/**
 * One redirect the client followed: the status that answered, the URL that was asked and the `Location` it named, as the
 * server wrote it (it may be relative). The URLs are as they were sent, so a signed URL still carries its signature here;
 * what an error, a capture, the ledger and the report show of them is masked.
 */
export interface RedirectHop {
  /** The 3xx status that answered. */
  readonly status: number;
  /** The URL that was asked, as sent. */
  readonly url: string;
  /** The `Location` header as the server wrote it; it may be relative. */
  readonly location?: string;
}

/** How the client treats a 3xx answer: follow it (the default, recording each hop) or return it as the response. */
export type RedirectMode = "follow" | "manual";

/** The most redirects the client follows for one request; one more is `AM4113`. */
export const MAX_REDIRECTS = 10;

/** The statuses that carry a `Location` the client follows, as fetch does. */
export const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** `"follow"` or `"manual"`; anything else is `AM4114`. */
export function redirectMode(value: unknown): RedirectMode {
  if (value === "follow" || value === "manual") {
    return value;
  }
  throw new HTTPBuilderError(
    "AM4114",
    `redirects takes "follow" (the default) or "manual", and was given ${typeof value === "string" ? `"${value}"` : String(value)}. ` +
      `With "manual" a 3xx is returned as the response, so a check can assert the redirect itself.`
  );
}

/**
 * Where a hop went: its `Location` resolved against the URL that was asked. A query string in the `Location` is carried over
 * as written, not re-encoded, so a masked value (`‹masked›`) stays readable. `undefined` for a hop that named none.
 *
 * @example
 * ```ts
 * import { hopTarget } from "@autometa/http";
 *
 * const next = hopTarget({ status: 302, url: "https://cafe.test/menu", location: "/menu/today" });
 * ```
 */
export function hopTarget(hop: RedirectHop): string | undefined {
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
    const resolved = path === "" ? `${base.origin}${base.pathname}` : new URL(path, base).href;
    return `${resolved}${rest}`;
  } catch {
    return location;
  }
}

/** `1 redirect`, `2 redirects`; `undefined` for none. */
export function redirectCount(hops: readonly unknown[]): string | undefined {
  return hops.length === 0 ? undefined : `${hops.length} ${hops.length === 1 ? "redirect" : "redirects"}`;
}
