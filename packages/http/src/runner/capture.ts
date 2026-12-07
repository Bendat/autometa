import { redact } from "@autometa/env";
import { attachToCurrent, currentLedgerContext } from "../ledger/context";
import type { HTTPPlugin, HTTPSettledContext } from "../plugins";

/** How much of a body a rendering keeps: a report is read by people, and a large body belongs in a file. */
export const DEFAULT_BODY_LIMIT = 4000;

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
      const url = request.fullUrl;
      const headers = { ...request.headers, ...stringHeaders((sent as { headers?: unknown }).headers) };
      const lines: string[] = [`${method} ${url}`, ...headerLines("> ", headers)];
      const body = render(request.data, limit);
      if (body !== undefined) {
        lines.push("", body);
      }
      lines.push("");
      const took = `${Math.max(0, Math.round(performance.now() - begun))} ms`;
      const attempts = exchange.attempt > 1 ? `, ${exchange.attempt} attempts` : "";
      if (response) {
        lines.push(`${response.status} ${response.statusText}`.trimEnd() + ` (${took}${attempts})`, ...headerLines("< ", response.headers));
        const answer = render(response.data, limit);
        if (answer !== undefined) {
          lines.push("", answer);
        }
      } else {
        lines.push(`no response (${took}${attempts}): ${error instanceof Error ? error.message : String(error)}`);
      }
      const name = `${method} ${new URL(url, "http://placeholder.invalid").pathname} ${response ? response.status : "no response"}`;
      await attachToCurrent(redact(lines.join("\n")), "text/plain", redact(name));
    },
  };
}

const stringHeaders = (value: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (value !== null && typeof value === "object") {
    for (const [name, header] of Object.entries(value as Record<string, unknown>)) {
      if (header !== undefined && header !== null) {
        out[name] = String(header);
      }
    }
  }
  return out;
};

const headerLines = (prefix: string, headers: Readonly<Record<string, string>>): string[] =>
  Object.entries(headers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${prefix}${name.toLowerCase()}: ${value}`);

/** A body as text, cut at `limit`: JSON for an object, the text itself otherwise, nothing for no body. */
const render = (value: unknown, limit: number): string | undefined => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > limit ? `${text.slice(0, limit)}… (${text.length - limit} more characters)` : text;
};
