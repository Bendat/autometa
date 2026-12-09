import { EnsureError } from "@autometa/assertions";
import { redact } from "@autometa/env";
import type { InternalStepContext } from "@autometa/suite-tree/internal";
import { attachToCurrent, currentLedgerContext } from "../ledger/context";
import { bytesAsText, maskHeaderValue } from "../runner/redaction";
import type { HTTPResponse } from "../http-response";
import { toPosixPath } from "./errors";
import type { StoredExchange } from "./exchange-store";
import type { MatcherRuntimeDef } from "./markers";

const FAILURE_BODY_LIMIT = 1000;

export function captureMappingCallSite(extraSkip = 0): string | undefined {
  const stack = new Error().stack;
  if (!stack) {
    return undefined;
  }
  const lines = stack.split("\n").slice(1 + extraSkip);
  for (const line of lines) {
    const normalized = toPosixPath(line);
    if (
      normalized.includes("packages/http/src/steps/") ||
      normalized.includes("packages/http/dist/steps/") ||
      normalized.includes("@autometa/http/steps") ||
      normalized.includes("node:internal") ||
      normalized.includes("(internal/")
    ) {
      continue;
    }
    const match = /\(([^()]+):(\d+):(\d+)\)\s*$/.exec(line) ?? /at\s+([^\s()]+):(\d+):(\d+)\s*$/.exec(line);
    if (match?.[1] && match[2]) {
      const file = toPosixPath(match[1]).replace(/^file:\/\//, "");
      const basenameOrRel = shortenCallSitePath(file);
      return `${basenameOrRel}:${match[2]}`;
    }
  }
  return undefined;
}

function shortenCallSitePath(filePath: string): string {
  const srcIdx = filePath.lastIndexOf("/src/");
  if (srcIdx !== -1) {
    return filePath.slice(srcIdx + 1);
  }
  const packagesIdx = filePath.lastIndexOf("/packages/");
  if (packagesIdx !== -1) {
    return filePath.slice(packagesIdx + 1);
  }
  const examplesIdx = filePath.lastIndexOf("/examples/");
  if (examplesIdx !== -1) {
    return filePath.slice(examplesIdx + 1);
  }
  return filePath;
}

function renderExcerpt(value: unknown, limit = FAILURE_BODY_LIMIT): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    const bytes = bytesAsText(value);
    if (bytes !== undefined) {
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
}

export async function formatMappedCheckFailure(options: FormatFailureOptions): Promise<string> {
  const { mappingLocation, phrase, summary, detail, response, exchange } = options;
  const lines: string[] = [];

  if (mappingLocation) {
    lines.push(`mapped in ${toPosixPath(mappingLocation)} → response '${phrase}' ${summary}`);
  } else {
    lines.push(`response '${phrase}' ${summary}`);
  }
  lines.push(redact(detail));

  const request = exchange?.response.request ?? response.request;
  const madeBy = exchange?.stepText ? `, made by: ${exchange.stepText}` : "";
  lines.push("");
  lines.push(`'${phrase}'${madeBy}`);

  if (request) {
    const method = (request.method ?? "GET").toUpperCase();
    const url = redact(request.fullUrl);
    const actionLoc = exchange?.mappingLocation ? ` (mapped in ${toPosixPath(exchange.mappingLocation)})` : "";
    lines.push(`  → ${method} ${url}${actionLoc}`);
    for (const [name, val] of Object.entries(request.headers ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`    ${name.toLowerCase()}: ${maskHeaderValue(String(val))}`);
    }
    const reqBody = renderExcerpt(request.data);
    if (reqBody !== undefined) {
      lines.push(`    ${reqBody}`);
    }
  }

  const durationSuffix = exchange ? `   ${Math.max(0, Math.round(exchange.durationMs))} ms` : "";
  lines.push(`  ← ${response.status}${response.statusText ? ` ${response.statusText}` : ""}${durationSuffix}`);
  const resBody = renderExcerpt(response.data);
  if (resBody !== undefined) {
    lines.push(`    ${resBody}`);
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
