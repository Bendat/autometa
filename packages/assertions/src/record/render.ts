/**
 * Turns the values of an assertion into what a record may hold. Every string is redacted as it is read, before anything
 * is cut: a secret cut in half would no longer be found.
 */
import { inspect } from "node:util";

import { sharedState } from "@autometa/errors";

/** `redact` from `@autometa/env`, read without importing it (D-114): where `env` was never loaded, no secret is known. */
const redactApi = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/assertions");

export const redactText = (text: string): string => redactApi.read()?.redact(text) ?? text;

/** A `compared` value, and a diff side, are cut to this many bytes. */
export const VALUE_LIMIT = 2048;
export const MESSAGE_LIMIT = 8192;
const EXPECTED_LIMIT = 120;
const DIFF_LIMIT = 16384;

const MAX_DEPTH = 6;
const MAX_MEMBERS = 100;
const MAX_NODES = 2000;

/** Headers that carry a credential: a whole response is a common subject, and it holds its request. */
const CREDENTIAL_KEY = /^(?:authorization|proxy-authorization|cookie|set-cookie)$/i;
const MASKED = "•••• redacted";

/** Text that `inspect` writes as it is, without quotes. */
class Bare {
  public constructor(private readonly text: string) {}
  public [inspect.custom](): string {
    return this.text;
  }
}

interface Walk {
  readonly json: boolean;
  readonly seen: Set<object>;
  nodes: number;
}

const note = (walk: Walk, text: string): unknown => (walk.json ? text : new Bare(text));

function safe(value: unknown, walk: Walk, depth: number): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (typeof value === "function") {
    return note(walk, `[Function ${value.name || "anonymous"}]`);
  }
  if (typeof value === "undefined") {
    return note(walk, "undefined");
  }
  if (typeof value === "bigint" || typeof value === "symbol") {
    return note(walk, redactText(String(value)));
  }
  if (typeof value === "number" && walk.json && !Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (value instanceof Date) {
    return note(walk, Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString());
  }
  if (value instanceof RegExp) {
    return note(walk, redactText(String(value)));
  }
  if (typeof (value as { asymmetricMatch?: unknown }).asymmetricMatch === "function") {
    return note(walk, redactText(String(value)));
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return note(walk, `[${value.byteLength} bytes]`);
  }
  if (walk.seen.has(value)) {
    return note(walk, "[Circular]");
  }
  if (depth >= MAX_DEPTH || walk.nodes >= MAX_NODES) {
    return note(walk, Array.isArray(value) ? "[Array]" : "[Object]");
  }
  walk.seen.add(value);
  walk.nodes += 1;
  try {
    if (Array.isArray(value) || value instanceof Set) {
      const all = [...value];
      const members = all.slice(0, MAX_MEMBERS).map((member) => safe(member, walk, depth + 1));
      if (all.length > MAX_MEMBERS) {
        members.push(note(walk, `... ${all.length - MAX_MEMBERS} more`));
      }
      return members;
    }
    const isError = value instanceof Error;
    const pairs: [unknown, unknown][] = isError
      ? [
          ["name", value.name],
          ["message", value.message],
        ]
      : value instanceof Map || (value as { [Symbol.toStringTag]?: unknown })[Symbol.toStringTag] === "Headers"
        ? [...(value as Iterable<[unknown, unknown]>)]
        : Object.keys(value).map((key) => [key, (value as Record<string, unknown>)[key]]);
    const out: Record<string, unknown> = {};
    for (const [key, member] of pairs.slice(0, MAX_MEMBERS)) {
      const name = redactText(String(key));
      out[name] = CREDENTIAL_KEY.test(name) ? MASKED : safe(member, walk, depth + 1);
    }
    if (pairs.length > MAX_MEMBERS) {
      out["..."] = note(walk, `${pairs.length - MAX_MEMBERS} more`);
    }
    return out;
  } finally {
    walk.seen.delete(value);
  }
}

/** `text` cut to `limit` bytes of UTF-8, never in the middle of a character. */
export function cap(text: string, limit: number): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= limit) {
    return { text, truncated: false };
  }
  let end = limit;
  while (end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) {
    end -= 1;
  }
  return { text: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

const written = (value: unknown, breakLength: number): string =>
  redactText(
    inspect(safe(value, { json: false, seen: new Set(), nodes: 0 }, 0), {
      depth: Infinity,
      breakLength,
      maxArrayLength: Infinity,
      maxStringLength: Infinity,
    })
  );

/** A value as text, cut to 2 KB; `undefined` when reading it threw. */
export function comparedValue(value: unknown): { readonly actual: string; readonly truncated?: true } | undefined {
  try {
    const { text, truncated } = cap(written(value, 80), VALUE_LIMIT);
    return { actual: text, ...(truncated ? { truncated: true as const } : {}) };
  } catch {
    return undefined;
  }
}

/** The arguments of a matcher on one short line, for a passing row to read as a sentence. */
export function expectedText(args: readonly unknown[]): string | undefined {
  try {
    const shown = args
      // A class is named (`toBeInstanceOf(Date)`); a callback says nothing a reader can use.
      .map((arg) => (typeof arg === "function" ? (/^[A-Z]/.test(arg.name) ? redactText(arg.name) : undefined) : written(arg, Infinity)))
      .filter((text): text is string => text !== undefined);
    if (shown.length === 0) {
      return undefined;
    }
    const line = shown.join(", ").replace(/\s*\n\s*/g, " ");
    const { text, truncated } = cap(line, EXPECTED_LIMIT);
    return truncated ? `${text}…` : text;
  } catch {
    return undefined;
  }
}

/** One side of a failure's diff as JSON: the value itself, redacted, or text when it is too large to carry. */
export function diffValue(value: unknown): unknown {
  try {
    const out = safe(value, { json: true, seen: new Set(), nodes: 0 }, 0);
    const json = JSON.stringify(out);
    return json === undefined || Buffer.byteLength(json) <= DIFF_LIMIT ? out : `${cap(json, DIFF_LIMIT).text}…`;
  } catch {
    return "[unreadable]";
  }
}

export function messageText(message: string, limit = MESSAGE_LIMIT): string {
  const { text, truncated } = cap(redactText(message), limit);
  return truncated ? `${text}…` : text;
}

/** The headings of the expected table and how many rows it has. */
export function tableSummary(expected: unknown): { readonly columns: string[]; readonly rows: number } | undefined {
  try {
    const table = expected as { raw?: () => string[][]; hashes?: () => object[] };
    if (typeof table.raw === "function") {
      const [header = [], ...rows] = table.raw();
      return { columns: header.map((name) => redactText(String(name))), rows: rows.length };
    }
    const rows = typeof table.hashes === "function" ? table.hashes() : (expected as object[]);
    const columns = new Set(rows.flatMap((row) => Object.keys(row)));
    return { columns: [...columns].map(redactText), rows: rows.length };
  } catch {
    return undefined;
  }
}
