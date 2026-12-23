import { redact } from "@autometa/env";
import { bytesOf, describeBytes } from "../content-type";
import { Masking, describeRevealed, maskingFor, revealedBy } from "../masking";
import { hopTarget, redirectCount } from "../redirects";
import { messageLines, shownRequest } from "../masked/message-view";
import { bytesAsText, maskBodyFields, maskHeaderValue, maskUrl } from "../masked/redaction";
import "./env-redaction";
import { attachToCurrent, currentLedgerContext } from "../ledger/context";
import type { HTTPPlugin, HTTPSettledContext } from "../plugins";

/** How much of a body a rendering keeps: a report is read by people, and a large body belongs in a file. */
export const DEFAULT_BODY_LIMIT = 4000;

/** How the capture attachment renders an exchange. */
export interface CaptureOptions {
  /** The most characters of a request or response body to keep; the rest is replaced by a count. Default 4000. */
  readonly bodyLimit?: number;
}

/**
 * The plugin behind `httpClient({ capture: true })`: after each call it attaches a text rendering of the exchange to the
 * running step, with the method and URL, the headers and a body excerpt of the request and the response. The ledger's
 * record never holds values (it names headers and parameters only); this rendering does, so **every line passes through
 * the env redactor first**: a value declared `.secret()` in any env the run has read shows as its mask (`‹CAFE_API_KEY›`),
 * whether it sits in a header, the URL or a body, as written, URL-encoded or in base64.
 *
 * Outside a run it does nothing, like the ledger.
 *
 * @example
 * ```ts
 * import { HTTP } from "@autometa/http";
 * import { capturePlugin } from "@autometa/http/runner";
 *
 * const cafe = HTTP.create({ plugins: [capturePlugin({ bodyLimit: 500 })] });
 * ```
 */
export function capturePlugin(options: CaptureOptions = {}): HTTPPlugin {
  const limit = options.bodyLimit ?? DEFAULT_BODY_LIMIT;
  const started = new WeakMap<object, number>();

  return {
    name: "http-capture",
    onRequest({ exchange }) {
      if (exchange && exchange.attempt === 1 && currentLedgerContext()) {
        started.set(exchange.key, performance.now());
      }
    },
    async onSettled({ request, options: sent, exchange, response, error }: HTTPSettledContext) {
      const begun = started.get(exchange.key);
      if (begun === undefined) {
        return;
      }
      started.delete(exchange.key);
      if (!currentLedgerContext()) {
        return;
      }
      const method = (request.method ?? "GET").toUpperCase();
      const masking = maskingFor(request);
      const url = request.fullUrl;
      const shownSent = shownRequest(request, masking);
      const headers = sentHeaders(shownSent.headers, (sent as { headers?: unknown }).headers);
      const lines: string[] = [`${method} ${maskUrl(url, masking)}`, ...headerLines("> ", headers, masking)];
      const body = render(shownSent.data);
      const { message } = shownSent;
      if (message !== undefined) {
        lines.push("", ...messageLines(`message (${message.envelope})`, message, (text) => excerpt(text, limit)));
        if (body !== undefined) {
          lines.push(`wire body: ${excerpt(body, limit)}`);
        }
      } else if (body !== undefined) {
        lines.push("", excerpt(body, limit));
      }
      lines.push("");
      const took = `${Math.max(0, Math.round(performance.now() - begun))} ms`;
      const attempts = exchange.attempt > 1 ? `, ${exchange.attempt} attempts` : "";
      if (response) {
        const hops = response.redirects ?? [];
        for (const hop of hops) {
          lines.push(`${hop.status} → ${maskUrl(hopTarget(hop) ?? hop.url, masking)}`);
        }
        const counted = redirectCount(hops);
        lines.push(
          `${response.status} ${response.statusText}`.trimEnd() + ` (${took}${attempts}${counted ? `, ${counted}` : ""})`,
          ...headerLines("< ", response.headers, masking)
        );
        const answer = render(maskBodyFields(response.data, masking), response.headers);
        if (answer !== undefined) {
          lines.push("", excerpt(answer, limit));
        }
      } else {
        lines.push(`no response (${took}${attempts}): ${error instanceof Error ? error.message : String(error)}`);
      }
      const shown = revealedBy(request, response);
      if (shown) {
        lines.push("", `shown by rule: ${describeRevealed(shown)}`);
      }
      const name = `${method} ${new URL(url, "http://placeholder.invalid").pathname} ${response ? response.status : "no response"}`;
      await attachToCurrent(redact(lines.join("\n")), "text/plain", redact(name));
    },
  };
}

/**
 * The headers that were sent: the request's own, then the per-call `headers` option laid over them, as the transports do
 * (a `null` or `undefined` value removes a header, whatever its casing).
 */
const sentHeaders = (own: Readonly<Record<string, string>>, override: unknown): Record<string, string> => {
  const out: Record<string, string> = { ...own };
  if (override !== null && typeof override === "object") {
    for (const [name, value] of Object.entries(override as Record<string, unknown>)) {
      for (const existing of Object.keys(out)) {
        if (existing.toLowerCase() === name.toLowerCase()) {
          delete out[existing];
        }
      }
      if (value !== undefined && value !== null) {
        out[name] = String(value);
      }
    }
  }
  return out;
};

const headerLines = (prefix: string, headers: Readonly<Record<string, string>>, masking: Masking): string[] =>
  Object.entries(headers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${prefix}${name.toLowerCase()}: ${maskHeaderValue(name, value, masking)}`);

/**
 * A body as text, whole: JSON for an object, the text itself otherwise, a request's bytes decoded as UTF-8 (a response's
 * are shown as a size and a type), nothing for no body.
 */
const render = (value: unknown, responseHeaders?: Readonly<Record<string, string>>): string | undefined => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "string") {
    return value;
  }
  // A response body of bytes is a size and a type, as a failure shows it (D-163): its content type said it is not text.
  const received = responseHeaders !== undefined ? bytesOf(value) : undefined;
  if (received !== undefined) {
    return describeBytes(received.byteLength, responseHeaders);
  }
  const bytes = bytesAsText(value);
  if (bytes !== undefined) {
    return bytes;
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
    return `(${(value as ArrayBufferView).byteLength} bytes that are not text)`;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/** The first `limit` characters of a body, cut after its secrets were masked so none can straddle the cut. */
const excerpt = (text: string, limit: number): string => {
  const masked = redact(text);
  return masked.length > limit ? `${masked.slice(0, limit)}… (${masked.length - limit} more characters)` : masked;
};
