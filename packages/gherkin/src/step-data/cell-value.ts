// One way to say "absent, null or a typed value" in a text cell. A table column of type `json` reads its cells with it,
// and so do the HTTP steps (a step table, the overlay step, the markers of a request body): see `readJsonCell`.
//
// `#null` and `#notpresent` are read once, where the text is written, and become values of their own: `nullMarker` and
// `absent`. They are not texts after that, so a later step never has to ask whether a text is a marker, and a text that
// merely looks like one (a quoted `"#null"`) is never changed. `plainValue` turns them into `null` and "no key" for whoever
// is handed the value.

const ABSENT: unique symbol = Symbol.for("@autometa/gherkin/absent");

/** The type of {@link absent}. */
export interface Absent {
  readonly [ABSENT]: true;
  toJSON(): undefined;
  toString(): string;
}

class AbsentValue implements Absent {
  readonly [ABSENT] = true as const;
  toJSON(): undefined {
    return undefined;
  }
  toString(): string {
    return "absent";
  }
}

/**
 * "This value is not there": a key it is set at is left out, and an array element is dropped. `#notpresent` in a cell is
 * this, and a function in an HTTP placeholder may return it. It is `undefined` that does not need a key to say so: an
 * object can carry `undefined`, but cannot say "leave this key out" with it.
 *
 * It is not a plain object, so nothing that walks a body mistakes it for one, and it is recognised by a brand, not by
 * identity, so two copies of the package agree about it.
 */
export const absent: Absent = Object.freeze(new AbsentValue());

/** True for {@link absent}. */
export function isAbsent(value: unknown): value is Absent {
  return typeof value === "object" && value !== null && (value as Partial<Absent>)[ABSENT] === true;
}


const NULL_MARKER: unique symbol = Symbol.for("@autometa/gherkin/null-marker");

/** The type of {@link nullMarker}. */
export interface NullMarker {
  readonly [NULL_MARKER]: true;
  toJSON(): null;
  toString(): string;
}

class NullMarkerValue implements NullMarker {
  readonly [NULL_MARKER] = true as const;
  toJSON(): null {
    return null;
  }
  toString(): string {
    return "null";
  }
}

/**
 * "This value is `null`, on purpose": what `#null` in a cell is, until {@link plainValue} turns it into `null`. It is not
 * the text `#null` and not `null` itself, so a value that is already `null` and a cell that said `#null` stay apart for as
 * long as it matters, and it is recognised by a brand, so two copies of the package agree about it.
 */
export const nullMarker: NullMarker = Object.freeze(new NullMarkerValue());

/** True for {@link nullMarker}. */
export function isNullMarker(value: unknown): value is NullMarker {
  return typeof value === "object" && value !== null && (value as Partial<NullMarker>)[NULL_MARKER] === true;
}

/** JSON's own grammar for a number: no leading `+`, no leading zero (`007` is text), no `.5`. */
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** `#null`, `#notpresent`, and the same words behind one or more backslashes (each level of escape loses one). */
const MARKER_WORD = /^(\\*)(#null|#notpresent)$/;

/**
 * Reads one text, once. Exactly `#null` is {@link nullMarker} and exactly `#notpresent` is {@link absent}; the same words
 * behind backslashes are the text, with one backslash fewer (`\#null` is `#null`). Every other text (`#fff`, `#nullable`,
 * `x #null y`) comes back as it is, and so does the text a marker was escaped into: nothing here adds a backslash.
 */
export function readMarker(text: string): unknown {
  const match = MARKER_WORD.exec(text);
  if (match === null) {
    return text;
  }
  const [, slashes = "", word = ""] = match;
  if (slashes === "") {
    return word === "#null" ? nullMarker : absent;
  }
  return `${slashes.slice(1)}${word}`;
}

/** Copies an array, running `visit` on each element: a hole stays a hole, and an element for which `drop` says so is taken out. */
function mapElements(items: readonly unknown[], visit: (item: unknown) => unknown, drop: (visited: unknown) => boolean): unknown[] {
  const out: unknown[] = [];
  for (let index = 0; index < items.length; index += 1) {
    if (!(index in items)) {
      out.length += 1;
      continue;
    }
    const visited = visit(items[index]);
    if (!drop(visited)) {
      out.push(visited);
    }
  }
  return out;
}

/** Reads the markers in a value that was written as JSON, however deep: each text goes through {@link readMarker}. Nothing is left out here. */
function readMarkers(value: unknown): unknown {
  if (typeof value === "string") {
    return readMarker(value);
  }
  if (Array.isArray(value)) {
    return value.map(readMarkers);
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, readMarkers(entry)]));
  }
  return value;
}

/**
 * What code that is handed a value sees: {@link nullMarker} is `null`, and {@link absent} is not there, so an object
 * loses the key and an array the element. Whole values too: a `nullMarker` is `null` and an `absent` is `undefined`.
 * Every text is as it is, a marker word included: texts are never read here. What it is given is not changed, and a
 * value with no marker in it comes back as the very same object.
 */
export function plainValue(value: unknown): unknown {
  if (isNullMarker(value)) {
    return null;
  }
  if (isAbsent(value)) {
    return undefined;
  }
  if (Array.isArray(value)) {
    const out = mapElements(value, (item) => (isAbsent(item) ? item : plainValue(item)), isAbsent);
    return out.length === value.length && value.every((item, index) => out[index] === item) && Object.keys(out).length === Object.keys(value).length ? value : out;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    let changed = false;
    for (const [key, entry] of Object.entries(value)) {
      if (isAbsent(entry)) {
        changed = true;
        continue;
      }
      const plain = plainValue(entry);
      changed ||= plain !== entry;
      out[key] = plain;
    }
    return changed ? out : value;
  }
  return value;
}

/** What {@link readJsonCell} made of a cell. */
export type JsonCellResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string };

/**
 * Reads a table cell as the value it stands for, once, with its markers as values of their own ({@link nullMarker} and
 * {@link absent}, also inside an object or an array). {@link readJsonCell} is the same reading, for code that wants
 * `null`. A cell is, in this order:
 *
 * 1. `#null` or `#notpresent`; `\#null` and `\#notpresent` are those words as text;
 * 2. a JSON number (`200`), `true`, `false`, a JSON string in double quotes (`"200"` is the text 200, and `"#null"` is the
 *    text `#null`, never a marker), an object or an array, in which markers are read the same way;
 * 3. otherwise the text as written (`Flat White`, `yes`, `007`, `null`, `#fff`, an empty cell).
 *
 * It is JSON's own reading and not a guess: no words to booleans, no locales, no dates. A cell that opens like JSON (`{`, `[`
 * or a double quote) and is not valid JSON, such as `"unfinished`, is `{ ok: false }`, so a typo is not sent as text.
 */
export function parseJsonCell(cell: string): JsonCellResult {
  const text = cell.trim();
  if (MARKER_WORD.test(text)) {
    return { ok: true, value: readMarker(text) };
  }
  if (text === "true" || text === "false" || JSON_NUMBER.test(text)) {
    return { ok: true, value: JSON.parse(text) as unknown };
  }
  const first = text[0];
  const opensObject = first === "{" || first === "[";
  // An opening double quote is enough: `"unfinished` is a typo to report, not text to send.
  const quoted = first === '"';
  if (!opensObject && !quoted) {
    return { ok: true, value: cell };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      ok: false,
      reason: `it opens like JSON but is not valid JSON (${error instanceof Error ? error.message : String(error)})`,
    };
  }
  // A string in double quotes is that text, even `"#null"`: only an object or an array has its texts read for markers.
  return { ok: true, value: typeof parsed === "string" ? parsed : readMarkers(parsed) };
}

/**
 * Reads a table cell as the value it stands for, as {@link parseJsonCell} does, and hands it over with `#null` as `null`
 * and `#notpresent` as {@link absent}, which a cell that is absent as a whole comes back as: the caller says what that
 * means (a table row has no such key). Inside an object or an array, an absent key or element is left out.
 */
export function readJsonCell(cell: string): JsonCellResult {
  const result = parseJsonCell(cell);
  if (!result.ok || isAbsent(result.value)) {
    return result;
  }
  return { ok: true, value: plainValue(result.value) };
}
