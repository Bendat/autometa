import { EnsureError } from "@autometa/assertions";
import { redact } from "@autometa/env";
import { captureSourceOutside, type InternalStepContext, type SourceRef } from "@autometa/suite-tree/internal";
import { attachToCurrent, currentLedgerContext } from "../ledger/context";
import { bytesOf, describeBytes } from "../content-type";
import { messageLines, shownRequest, shownResponseMessage } from "../masked/message-view";
import { bytesAsText, maskBodyFields, maskHeaderValue, maskUrl } from "../masked/redaction";
import "../runner/env-redaction";
import { MASK, describeRevealed, maskingFor, revealedBy, type Masking } from "../masking";
import { hopTarget, redirectCount } from "../redirects";
import type { Delivery, Envelope, Message, RequestMessage } from "../envelopes/types";
import type { HTTPRequest } from "../http-request";
import { HTTPResponse } from "../http-response";
import { displayLocation } from "./location";
import type { StoredExchange } from "./exchange-store";
import { hiddenHeaders, type Exchanged, type Hidden, type Readable } from "./masked-comparison";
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

/** The masks that apply to the exchange a check reads. */
export const maskingOfExchange = (response: HTTPResponse<unknown>, exchange: StoredExchange | undefined): Masking =>
  maskingFor(exchange?.response.request ?? response.request);

/**
 * The message a check read in a response as it is shown, with the response body to show beside it; `undefined` when what
 * is there is not the envelope's. `read` is the message already read, when the check has it.
 */
function shownMessageIn(
  response: HTTPResponse<unknown>,
  site: MessageSite,
  masking: Masking,
  read?: Message
): { readonly given: Message; readonly message: Message; readonly data: unknown } | undefined {
  const { envelope, at } = site;
  const readFrom = ({ body, headers }: Delivery) => {
    const result = readMessage(envelope, { data: body, headers } as HTTPResponse<unknown>, at);
    if (!result.ok) {
      throw new Error(result.detail);
    }
    return result.message;
  };
  const sent = { body: response.data, headers: response.headers };
  let given;
  try {
    given = read ?? readFrom(sent);
  } catch {
    return undefined;
  }
  return { given, ...shownResponseMessage(given, sent, readFrom, masking) };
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
  const shown = site === undefined ? undefined : shownMessageIn(response, site, masking);
  if (site === undefined || shown === undefined) {
    return undefined;
  }
  const { envelope, at } = site;
  const label = at === undefined ? `response message (${envelope.name})` : `message (${envelope.name}) at "${at}"`;
  return { lines: messageLines(label, shown.message, cut), data: shown.data };
}

/** What a check compares with, as it is shown: the response body, or the payload of the message read in it. */
export function shownSubject(response: HTTPResponse<unknown>, site: MessageSite | undefined, masking: Masking): unknown {
  if (site === undefined) {
    return maskBodyFields(response.data, masking);
  }
  const shown = shownMessageIn(response, site, masking);
  return shown === undefined ? MASK : shown.message.payload;
}

/** The attributes of the message read in a response, as they are shown. */
export function shownAttributes(response: HTTPResponse<unknown>, site: MessageSite, masking: Masking): unknown {
  return shownMessageIn(response, site, masking)?.message.attributes;
}

/** Why a message could not be read, told of the body as it may be shown: the reason can quote what it found. */
export function shownUnreadable(response: HTTPResponse<unknown>, site: MessageSite, masking: Masking, detail: string): string {
  try {
    const masked = { data: maskBodyFields(response.data, masking), headers: response.headers } as HTTPResponse<unknown>;
    const again = readMessage(site.envelope, masked, site.at);
    return again.ok ? detail : again.detail;
  } catch {
    // Masking never takes the place of the failure it masks.
    return detail;
  }
}

/** The message `request` was written from, as a rendering of the request shows it; hidden when that cannot be told. */
function shownRequestMessage(request: HTTPRequest<unknown>, masking: Masking): Pick<RequestMessage, "payload" | "attributes"> {
  const hidden = { payload: MASK };
  try {
    return shownRequest(request, masking).message ?? hidden;
  } catch {
    return hidden;
  }
}

/** What a custom check can compare of the responses it can read, as each is and as it is shown. */
export function readableBy(
  checked: HTTPResponse<unknown>,
  responses: Readonly<Record<string, HTTPResponse<unknown>>>,
  message?: { readonly site: MessageSite; readonly message: Message }
): Exchanged {
  const readable: Readable[] = [];
  const headers: Hidden[] = [];
  const body = (actual: unknown, shown: unknown, masking: Masking): Readable => ({ target: actual, actual, shown, kind: "body", masking });
  const whole = (target: unknown, actual: unknown, shown: unknown, masking: Masking): Readable => ({
    target,
    actual,
    shown,
    kind: "whole",
    masking,
  });
  // A response or a request by its parts, as a plain object, so that each part can be shown as its own mask says.
  const partsOf = (exchanged: HTTPResponse<unknown> | HTTPRequest<unknown>, masking: Masking) => {
    const given = exchanged.headers ?? {};
    const headerShown = Object.fromEntries(
      Object.entries(given).map(([name, value]) => [name, typeof value === "string" ? maskHeaderValue(name, value, masking) : value])
    );
    const data = maskBodyFields(exchanged.data, masking);
    return { actual: { ...exchanged, data: exchanged.data, headers: given }, shown: { ...exchanged, data, headers: headerShown } };
  };
  const add = (response: HTTPResponse<unknown>): void => {
    const { request } = response;
    const masking = maskingFor(request);
    const partsRead = <T extends HTTPResponse<unknown> | HTTPRequest<unknown>>(exchanged: T) => {
      const parts = partsOf(exchanged, masking);
      readable.push(
        body(parts.actual.data, parts.shown.data, masking),
        { target: exchanged.headers, actual: parts.actual.headers, shown: parts.shown.headers, kind: "headers", masking }
      );
      headers.push(...hiddenHeaders(parts.actual.headers, masking));
      return parts;
    };
    const answered = partsRead(response);
    if (request === undefined) {
      readable.push(whole(response, answered.actual, answered.shown, masking));
      return;
    }
    const asked = partsRead(request);
    // The message a request was written from is shown as the request's rendering shows it.
    const { message: written } = request;
    let askedShown: object = asked.shown;
    if (written !== undefined) {
      const masked = shownRequestMessage(request, masking);
      readable.push(body(written.payload, masked.payload, masking), body(written.attributes, masked.attributes, masking));
      askedShown = { ...asked.shown, message: masked };
    }
    readable.push(
      whole(request, asked.actual, askedShown, masking),
      whole(response, { ...answered.actual, request: asked.actual }, { ...answered.shown, request: askedShown }, masking)
    );
  };
  add(checked);
  for (const name of Object.keys(responses)) {
    let other: HTTPResponse<unknown> | undefined;
    try {
      other = responses[name];
    } catch {
      // A response no step of this scenario has stored holds nothing.
    }
    if (other !== undefined && other !== checked) add(other);
  }
  if (message !== undefined) {
    const masking = maskingFor(checked.request);
    const shown = shownMessageIn(checked, message.site, masking, message.message);
    if (shown !== undefined) {
      const { payload, attributes } = shown.given;
      const masked = { payload: shown.message.payload, attributes: shown.message.attributes };
      readable.push(
        body(payload, masked.payload, masking),
        body(attributes, masked.attributes, masking),
        whole(message.message, { payload, attributes }, masked, masking)
      );
    }
  }
  // A response the check asked for itself is shown by its own request's masks.
  const read = (value: unknown): Readable | undefined => {
    if (!(value instanceof HTTPResponse) || readable.some(({ target }) => target === value)) return undefined;
    add(value);
    return readable.find(({ target }) => target === value);
  };
  return { readable, headers, read };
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
