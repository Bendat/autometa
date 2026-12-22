import { EnsureError } from "@autometa/assertions";
import { redact } from "@autometa/env";
import { captureSourceOutside, type InternalStepContext, type SourceRef } from "@autometa/suite-tree/internal";
import { attachToCurrent, currentLedgerContext } from "../ledger/context";
import { bytesOf, describeBytes } from "../content-type";
import { messageLines, shownRequest, shownResponseMessage } from "../runner/message-view";
import { bytesAsText, maskBodyFields, maskHeaderValue, maskUrl } from "../runner/redaction";
import { describeRevealed, maskingFor, revealedBy, type Masking } from "../masking";
import { hopTarget, redirectCount } from "../redirects";
import type { Delivery, Envelope } from "../envelopes/types";
import type { HTTPResponse } from "../http-response";
import { displayLocation } from "./location";
import type { StoredExchange } from "./exchange-store";
import { readMessage } from "./messages";
import type { MatcherRuntimeDef } from "./markers";

const FAILURE_BODY_LIMIT = 1000;

/** Where a project wrote a mapping: the step `source` the tree is handed, and the place a message names. */
export interface MappingSite {
  readonly source: SourceRef;
  /**
   * `file:line` with the absolute file. It is shown through `displayLocation` when a message is built (project-relative,
   * with `/`), as the project's root is not known yet while the mapping is being imported.
   */
  readonly location: string;
}

/**
 * Where the project called `defineHttpSteps`: the first frame that is not a file of `@autometa/http` or of another Autometa
 * package that registers on a project's behalf. The tree judges the frames by the owning package's name, which holds for
 * the workspace's source, any file of the split build (`dist/chunk-*`) and an installed copy alike, and maps a bundled
 * step file back to its own file and line.
 */
export function captureMappingSite(): MappingSite | undefined {
  const source = captureSourceOutside("@autometa/http");
  if (source?.file === undefined) {
    return undefined;
  }
  return { source, location: source.line === undefined ? source.file : `${source.file}:${source.line}` };
}

/**
 * A body as a failure shows it. A response body that is bytes is `N bytes of <type>` (D-163): its content type said it is
 * not text, so it is not shown as text even when it happens to decode. A request body of bytes is shown as text when it
 * is text, and as a count when it is not.
 */
function renderExcerpt(value: unknown, limit = FAILURE_BODY_LIMIT, responseHeaders?: HTTPResponse<unknown>["headers"]): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    const received = responseHeaders !== undefined ? bytesOf(value) : undefined;
    const bytes = received === undefined ? bytesAsText(value) : undefined;
    if (received !== undefined) {
      return describeBytes(received.byteLength, responseHeaders);
    } else if (bytes !== undefined) {
      text = bytes;
    } else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
      return `(${(value as ArrayBufferView).byteLength} bytes that are not text)`;
    } else {
      try {
        text = JSON.stringify(value) ?? String(value);
      } catch {
        text = String(value);
      }
    }
  }
  return cut(text, limit);
}

/** Text with its secrets masked, shortened to `limit` characters. */
function cut(text: string, limit = FAILURE_BODY_LIMIT): string {
  // Redact before slicing so a secret never straddles the truncation point.
  const masked = redact(text);
  return masked.length > limit ? `${masked.slice(0, limit)}… (${masked.length - limit} more characters)` : masked;
}

export interface FormatFailureOptions {
  readonly mappingLocation?: string;
  readonly phrase: string;
  readonly summary: string;
  readonly detail: string;
  readonly response: HTTPResponse<unknown>;
  readonly exchange?: StoredExchange;
  /** Where the check read a message in the response: it is shown decoded, above the wire body. */
  readonly messageAt?: MessageSite;
}

/** The value at `at` of the response body (the whole response without it), read with `envelope`. */
export interface MessageSite {
  readonly envelope: Envelope;
  readonly at?: string;
}

/**
 * The lines that show the message a check read in a response, and the response body to show under them; `undefined` when
 * the check read none, or what is there is not the envelope's (the failure's detail says so).
 */
function receivedMessage(
  response: HTTPResponse<unknown>,
  site: MessageSite | undefined,
  masking: Masking
): { readonly lines: readonly string[]; readonly data: unknown } | undefined {
  if (site === undefined) {
    return undefined;
  }
  const { envelope, at } = site;
  const read = ({ body, headers }: Delivery) => {
    const result = readMessage(envelope, { data: body, headers } as HTTPResponse<unknown>, at);
    if (!result.ok) {
      throw new Error(result.detail);
    }
    return result.message;
  };
  const sent = { body: response.data, headers: response.headers };
  let message;
  try {
    message = read(sent);
  } catch {
    return undefined;
  }
  const shown = shownResponseMessage(message, sent, read, masking);
  const label = at === undefined ? `response message (${envelope.name})` : `message (${envelope.name}) at "${at}"`;
  return { lines: messageLines(label, shown.message, cut), data: shown.data };
}

export async function formatMappedCheckFailure(options: FormatFailureOptions): Promise<string> {
  const { mappingLocation, phrase, summary, detail, response, exchange } = options;
  const lines: string[] = [];

  if (mappingLocation) {
    lines.push(`mapped in ${displayLocation(mappingLocation)} → response '${phrase}' ${summary}`);
  } else {
    lines.push(`response '${phrase}' ${summary}`);
  }
  lines.push(redact(detail));

  const request = exchange?.response.request ?? response.request;
  const madeBy = exchange?.stepText ? `, made by: ${exchange.stepText}` : "";
  lines.push("");
  lines.push(`'${phrase}'${madeBy}`);

  const masking = maskingFor(request);
  if (request) {
    const method = (request.method ?? "GET").toUpperCase();
    const url = maskUrl(request.fullUrl, masking);
    const actionLoc = exchange?.mappingLocation ? ` (mapped in ${displayLocation(exchange.mappingLocation)})` : "";
    lines.push(`  → ${method} ${url}${actionLoc}`);
    const shownSent = shownRequest(request, masking);
    for (const [name, val] of Object.entries(shownSent.headers).sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`    ${name.toLowerCase()}: ${maskHeaderValue(name, String(val), masking)}`);
    }
    const reqBody = renderExcerpt(shownSent.data);
    const { message } = shownSent;
    if (message !== undefined) {
      lines.push(...messageLines(`message (${message.envelope})`, message, cut).map((line) => `    ${line}`));
    }
    if (reqBody !== undefined) {
      lines.push(`    ${message === undefined ? "" : "wire body: "}${reqBody}`);
    }
  }

  const hops = response.redirects ?? [];
  for (const hop of hops) {
    lines.push(`    ${hop.status} → ${maskUrl(hopTarget(hop) ?? hop.url, masking)}`);
  }
  const counted = redirectCount(hops);
  const durationSuffix = exchange ? `   ${Math.max(0, Math.round(exchange.durationMs))} ms` : "";
  lines.push(
    `  ← ${response.status}${response.statusText ? ` ${response.statusText}` : ""}${durationSuffix}${counted ? ` (${counted})` : ""}`
  );
  const received = receivedMessage(response, options.messageAt, masking);
  if (received !== undefined) {
    lines.push(...received.lines.map((line) => `    ${line}`));
  }
  const answered = received === undefined ? maskBodyFields(response.data, masking) : received.data;
  const resBody = renderExcerpt(answered, FAILURE_BODY_LIMIT, response.headers);
  if (resBody !== undefined) {
    lines.push(`    ${received === undefined ? "" : "wire body: "}${resBody}`);
  }
  const shown = request ? revealedBy(request, response) : undefined;
  if (shown) {
    lines.push(`    shown by rule: ${describeRevealed(shown)}`);
  }

  const rendered = lines.join("\n");
  if (currentLedgerContext()) {
    await attachToCurrent(rendered, "text/plain", redact(`HTTP check failed: ${phrase}`));
  }
  return rendered;
}

/**
 * A failed check in a mapped HTTP step. An `EnsureError`, like every other failed assertion, so reporters,
 * `instanceof EnsureError`, redaction and soft collection treat it the same way. The rendered text already
 * states the expectation and the response, so `EnsureError`'s appended Expected/Received/Matcher lines are dropped.
 */
export class MappedCheckError extends EnsureError {
  constructor(message: string, actual?: unknown) {
    super({ matcher: "check", message, actual });
    this.message = message;
  }
}

export function formatEnsureFailureDetail(error: unknown): string {
  if (error instanceof Error) {
    return redact(error.message);
  }
  return redact(String(error));
}

export function collectVisibleMatchers(
  stepCtx: InternalStepContext | undefined
): Record<string, MatcherRuntimeDef> {
  const nodeMatchers: Record<string, MatcherRuntimeDef> = {};
  if (stepCtx) {
    for (const node of stepCtx.chain) {
      Object.assign(nodeMatchers, node.own.matchers);
    }
  }
  return nodeMatchers;
}

export async function reportCheckFailure(
  stepCtx: InternalStepContext | undefined,
  options: FormatFailureOptions
): Promise<void> {
  const rendered = await formatMappedCheckFailure(options);
  if (stepCtx?.fail) {
    stepCtx.fail(rendered);
    return;
  }
  throw new MappedCheckError(rendered, options.response.status);
}
