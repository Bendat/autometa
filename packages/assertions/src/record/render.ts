/**
 * Turns the values of an assertion into what a record may hold. Every string is redacted as it is read, before anything
 * is cut: a secret cut in half would no longer be found.
 *
 * Recording must not change what is under test, so no getter is called: properties are read by their descriptors, and an
 * accessor is named as `inspect` names it.
 */
import { inspect } from "node:util";

import { sharedState } from "@autometa/errors";

import { pathAsArray } from "../core/expect-utils";
import { columnPaths } from "../matchers/column-paths";

/** `redact` from `@autometa/env`, read without importing it (D-114): where `env` was never loaded, no secret is known. */
const redactApi = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/assertions");

/** How many times a secret or a credential has been taken out of a value, so that a record can say it was (`masked`). */
let maskings = 0;

export function redactText(text: string): string {
  const redacted = redactApi.read()?.redact(text) ?? text;
  if (redacted !== text) {
    maskings += 1;
  }
  return redacted;
}

/** How many times a limit has left part of a value out of what was rendered, so that a diff can say it may not show it all. */
let cuts = 0;

/** Runs `build` and says whether anything it rendered had a value masked. */
export function watchingMasks<R>(build: () => R): { readonly result: R; readonly masked: boolean } {
  const before = maskings;
  const result = build();
  return { result, masked: maskings > before };
}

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

/** The descriptor of `key` on `object` or what it inherits from. */
function descriptorOf(object: object, key: PropertyKey): PropertyDescriptor | undefined {
  for (let at: object | null = object; at !== null; at = Object.getPrototypeOf(at) as object | null) {
    const found = Object.getOwnPropertyDescriptor(at, key);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

/** A data property's value; `undefined` for an accessor, which is not called. */
const dataOf = (object: object, key: PropertyKey): unknown => descriptorOf(object, key)?.value;

/** What a row shows of one property. */
function property(descriptor: PropertyDescriptor | undefined, walk: Walk, depth: number): unknown {
  if (descriptor?.get !== undefined) {
    return note(walk, descriptor.set !== undefined ? "[Getter/Setter]" : "[Getter]");
  }
  if (descriptor?.set !== undefined) {
    return note(walk, "[Setter]");
  }
  return safe(descriptor?.value, walk, depth);
}

/** The first members of a `Map` or `Set`, by the built-in iterator, and how many it holds. */
function firstOf(value: Map<unknown, unknown> | Set<unknown>): { readonly first: unknown[]; readonly total: number } {
  const prototype = value instanceof Map ? Map.prototype : Set.prototype;
  const total = Object.getOwnPropertyDescriptor(prototype, "size")?.get?.call(value) as number;
  const first: unknown[] = [];
  const members = value instanceof Map ? Map.prototype.entries.call(value) : Set.prototype.values.call(value);
  for (const member of members) {
    if (first.length === MAX_MEMBERS) {
      break;
    }
    first.push(member);
  }
  return { first, total };
}

/** The members of an array or a `Set`, as a list that says how many it left out. */
function listed(value: readonly unknown[] | Set<unknown>, walk: Walk, depth: number): unknown[] {
  let members: unknown[];
  let total: number;
  if (value instanceof Set) {
    const held = firstOf(value);
    total = held.total;
    members = held.first.map((member) => safe(member, walk, depth + 1));
  } else {
    total = value.length;
    members = Array.from({ length: Math.min(total, MAX_MEMBERS) }, (_, index) =>
      property(Object.getOwnPropertyDescriptor(value, index), walk, depth + 1)
    );
  }
  if (total > MAX_MEMBERS) {
    cuts += 1;
    members.push(note(walk, `... ${total - MAX_MEMBERS} more`));
  }
  return members;
}

/** The named members of an object: at most {@link MAX_MEMBERS}, chosen before any of them is read. */
function named(value: object, walk: Walk, depth: number): Record<string, unknown> {
  let keys: unknown[];
  let total: number;
  let read: (key: unknown, index: number) => unknown;
  const ofKey = (key: unknown): unknown => property(descriptorOf(value, key as PropertyKey), walk, depth + 1);
  if (value instanceof Error) {
    keys = ["name", "message"];
    total = keys.length;
    read = ofKey;
  } else if (value instanceof Map || dataOf(value, Symbol.toStringTag) === "Headers") {
    const held = value instanceof Map ? firstOf(value) : undefined;
    const pairs = (held?.first ?? [...(value as Iterable<unknown>)]) as [unknown, unknown][];
    total = held?.total ?? pairs.length;
    keys = pairs.slice(0, MAX_MEMBERS).map(([key]) => key);
    read = (_key, index) => safe(pairs[index]?.[1], walk, depth + 1);
  } else {
    const all = Object.keys(value);
    total = all.length;
    keys = all.slice(0, MAX_MEMBERS);
    read = ofKey;
  }
  const out: Record<string, unknown> = {};
  keys.forEach((key, index) => {
    const name = redactText(String(key));
    if (CREDENTIAL_KEY.test(name)) {
      maskings += 1;
      own(out, name, MASKED);
    } else {
      own(out, name, read(key, index));
    }
  });
  if (total > MAX_MEMBERS) {
    cuts += 1;
    own(out, "...", note(walk, `${total - MAX_MEMBERS} more`));
  }
  return out;
}

/** Sets an own data property, so a key such as `__proto__` is recorded as a key, not passed to the prototype setter. */
function own(out: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
}

function safe(value: unknown, walk: Walk, depth: number): unknown {
  if (typeof value === "string") {
    return redactText(value);
  }
  if (typeof value === "function") {
    return note(walk, `[Function ${(dataOf(value, "name") as string | undefined) || "anonymous"}]`);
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
    const time = Date.prototype.getTime.call(value);
    return note(walk, Number.isNaN(time) ? "Invalid Date" : new Date(time).toISOString());
  }
  if (value instanceof RegExp) {
    return note(walk, redactText(String(value)));
  }
  if (typeof dataOf(value, "asymmetricMatch") === "function") {
    return note(walk, redactText(String(value)));
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return note(walk, `[${value.byteLength} bytes]`);
  }
  if (walk.seen.has(value)) {
    return note(walk, "[Circular]");
  }
  if (depth >= MAX_DEPTH || walk.nodes >= MAX_NODES) {
    cuts += 1;
    return note(walk, Array.isArray(value) ? "[Array]" : "[Object]");
  }
  walk.seen.add(value);
  walk.nodes += 1;
  try {
    return Array.isArray(value) || value instanceof Set ? listed(value, walk, depth) : named(value, walk, depth);
  } finally {
    walk.seen.delete(value);
  }
}

/** `text` cut to `limit` bytes of UTF-8, never in the middle of a character. */
export function cap(text: string, limit: number): { readonly text: string; readonly truncated: boolean } {
  // No UTF-16 unit takes more than three bytes of UTF-8, so a short text is known to fit without encoding it.
  if (text.length * 3 <= limit) {
    return { text, truncated: false };
  }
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

/** {@link safe} for a whole value. A primitive holds no members, so it needs no walk. */
function shown(value: unknown): unknown {
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return value;
  }
  return typeof value === "string" ? redactText(value) : safe(value, { json: false, seen: new Set(), nodes: 0 }, 0);
}

const written = (value: unknown, breakLength: number): string =>
  redactText(
    inspect(shown(value), {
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

/** The accessor every typed array inherits its `length` from. */
const TYPED_ARRAY_LENGTH = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype) as object, "length")?.get;

/** The `length` that `toHaveLength` read, or nothing where the value has none. */
export function comparedLength(value: unknown): { readonly actual: string; readonly truncated?: true } | undefined {
  try {
    if (value === null || value === undefined) {
      return undefined;
    }
    const found = descriptorOf(Object(value) as object, "length");
    // A typed array's `length` is an accessor of the language's own, safe to call. Any other accessor is the subject's
    // code, one that overrides it included: it is not run, and the row says no length.
    const length: unknown = found?.get !== undefined && found.get === TYPED_ARRAY_LENGTH ? found.get.call(value) : found?.value;
    return typeof length === "number" ? comparedValue(length) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The property that `toHaveProperty` read at `path`, or nothing where there is none. Read by descriptors, so no getter is
 * called again, and masked as a whole where a name on the way is a credential's: the value alone no longer says so.
 */
export function comparedProperty(value: unknown, path: unknown): { readonly actual: string; readonly truncated?: true } | undefined {
  try {
    const segments = Array.isArray(path) ? path.map(String) : (pathAsArray(path as string) as string[]);
    let at = value;
    let accessor: PropertyDescriptor | undefined;
    for (const segment of segments) {
      if (at === null || at === undefined) {
        return undefined;
      }
      const found = descriptorOf(Object(at) as object, segment);
      if (found === undefined) {
        return undefined;
      }
      if (found.get !== undefined || found.set !== undefined) {
        accessor = found;
        break;
      }
      at = found.value;
    }
    if (segments.some((segment) => CREDENTIAL_KEY.test(segment))) {
      maskings += 1;
      return { actual: MASKED };
    }
    if (accessor !== undefined) {
      return { actual: accessor.get === undefined ? "[Setter]" : accessor.set === undefined ? "[Getter]" : "[Getter/Setter]" };
    }
    return comparedValue(at);
  } catch {
    return undefined;
  }
}

/** The arguments of a matcher on one short line, for a passing row to read as a sentence. */
export function expectedText(args: readonly unknown[]): string | undefined {
  try {
    const shown = args
      // A class is named (`toBeInstanceOf(Date)`); a callback says nothing a reader can use.
      .map((arg) => {
        if (typeof arg !== "function") {
          return written(arg, Infinity);
        }
        const name = String(dataOf(arg, "name") ?? "");
        return /^[A-Z]/.test(name) ? redactText(name) : undefined;
      })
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
    if (json === undefined || Buffer.byteLength(json) <= DIFF_LIMIT) {
      return out;
    }
    cuts += 1;
    return `${cap(json, DIFF_LIMIT).text}…`;
  } catch {
    cuts += 1;
    return "[unreadable]";
  }
}

/**
 * The sides of a failure's diff, each rendered by {@link diffValue}. A side is rendered when its key is given. `lossy`
 * says a limit (members, depth or size) left part of one out, so the two may read the same where the values differ.
 */
export function diffSides(sides: { readonly expected?: unknown; readonly actual?: unknown }): {
  readonly expected?: unknown;
  readonly actual?: unknown;
  readonly lossy?: true;
} {
  const before = cuts;
  const out = {
    ...("expected" in sides ? { expected: diffValue(sides.expected) } : {}),
    ...("actual" in sides ? { actual: diffValue(sides.actual) } : {}),
  };
  return cuts > before ? { ...out, lossy: true } : out;
}

export function messageText(message: string, limit = MESSAGE_LIMIT): string {
  const { text, truncated } = cap(redactText(message), limit);
  return truncated ? `${text}…` : text;
}

/** The headings of the expected table, as written, and how many rows it has. */
function tableShape(expected: unknown): { readonly columns: readonly string[]; readonly rows: number } {
  const table = expected as { raw?: () => string[][]; hashes?: () => object[] };
  if (typeof table.raw === "function") {
    const [header = [], ...rows] = table.raw();
    return { columns: header.map(String), rows: rows.length };
  }
  const rows = typeof table.hashes === "function" ? table.hashes() : (expected as object[]);
  return { columns: [...new Set(rows.flatMap((row) => Object.keys(row)))], rows: rows.length };
}

const MISSING = Symbol("missing");

/** The field a column reads, as the table matchers find it, but by descriptor, so that no getter is called again. */
function cellOf(row: unknown, column: string): { readonly value: unknown; readonly path: readonly string[] } {
  for (const path of columnPaths(column)) {
    let current: unknown = row;
    let found = true;
    for (const [at, segment] of path.entries()) {
      const holds = (typeof current === "object" && current !== null) || typeof current === "function";
      const descriptor = holds ? descriptorOf(current as object, segment) : undefined;
      if (descriptor === undefined) {
        found = false;
        break;
      }
      if (descriptor.get !== undefined) {
        // Only the last segment can be named as an accessor: nothing is read through one.
        found = at === path.length - 1;
        current = "[Getter]";
        break;
      }
      current = descriptor.value;
    }
    if (found) {
      return { value: current, path };
    }
  }
  return { value: MISSING, path: column.split(".") };
}

/** A cell as a table shows it: text as it is, anything else as a compared value is written. */
function cellText({ value: cell, path }: ReturnType<typeof cellOf>): string {
  if (cell === MISSING) {
    return "(missing)";
  }
  // By the field the column reads, so that `headers.authorization` is masked as the header inside the object is.
  if (path.some((segment) => CREDENTIAL_KEY.test(segment))) {
    maskings += 1;
    return MASKED;
  }
  return typeof cell === "string" ? redactText(cell) : written(cell, Infinity);
}

/**
 * The subject's rows cut to `columns`, redacted, as many as fit in the 2 KB of a compared value (at most
 * {@link MAX_MEMBERS}); a cell that does not fit alone is cut.
 */
function tableCells(subject: readonly unknown[], columns: readonly string[]): { cells: string[][]; truncated?: true } {
  const table: string[][] = [];
  let left = VALUE_LIMIT;
  let truncated = subject.length > MAX_MEMBERS;
  for (const row of subject.slice(0, MAX_MEMBERS)) {
    const cells: string[] = [];
    for (const column of columns) {
      const { text, truncated: cut } = cap(cellText(cellOf(row, column)), Math.max(left, 0));
      truncated ||= cut;
      left -= Buffer.byteLength(text);
      cells.push(cut ? `${text}…` : text);
    }
    table.push(cells);
    if (left <= 0) {
      truncated ||= table.length < subject.length;
      break;
    }
  }
  return { cells: table, ...(truncated ? { truncated: true as const } : {}) };
}

/**
 * What a table check compared: the expected table's columns and row count, and the subject's rows cut to those columns as
 * text in `cells` (redacted and capped). Fields no column names are left out.
 */
export function tableCompared(
  expected: unknown,
  subject: unknown
): { readonly columns: string[]; readonly rows: number; readonly cells?: string[][]; readonly truncated?: true } | undefined {
  try {
    const { columns, rows } = tableShape(expected);
    return { columns: columns.map(redactText), rows, ...(Array.isArray(subject) ? tableCells(subject, columns) : {}) };
  } catch {
    return undefined;
  }
}
