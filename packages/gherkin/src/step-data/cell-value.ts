// One way to say "absent, null or a typed value" in a text cell. A table column of type `json` reads its cells with it,
// and so do the HTTP steps (a step table, the overlay step, the markers of a request body): see `readJsonCell`.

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

const NULL_MARKER = "#null";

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

function readMarker(text: string): unknown {
  const match = MARKER_WORD.exec(text);
  if (match === null) {
    return text;
  }
  const [, slashes = "", word = ""] = match;
  if (slashes === "") {
    return word === NULL_MARKER ? null : absent;
  }
  return `${slashes.slice(1)}${word}`;
}

/** Copies an array, running `visit` on each element: a hole stays a hole, and an element for which `visit` says drop is taken out. */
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

/** Removes {@link absent} from an object (the key) and from an array (the element), however deep. Nothing else changes. */
export function dropAbsent(value: unknown): unknown {
  if (Array.isArray(value)) {
    return mapElements(value, (item) => (isAbsent(item) ? item : dropAbsent(item)), isAbsent);
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (!isAbsent(entry)) {
        out[key] = dropAbsent(entry);
      }
    }
    return out;
  }
  return value;
}

export interface ResolveMarkersOptions {
  /**
   * Leave {@link absent} where it is found, so a merge into another value can carry it and a later {@link dropAbsent} take
   * the key out of the merged result. Without it, an absent key or element is dropped.
   */
  readonly keepAbsent?: boolean;
}

/**
 * Reads the markers in a value, however deep: a text that is exactly `#null` is `null`, one that is exactly `#notpresent`
 * is {@link absent}, and `\#null` and `\#notpresent` are those texts. Every other text (`#fff`, `#nullable`) is as it is.
 * An object loses the keys that are absent and an array the elements. Whole-value only: a text that merely contains
 * `#null` is not a marker. What it is given is not changed.
 *
 * A value that is absent as a whole comes back as {@link absent}; the caller says what that means.
 */
export function resolveMarkers(value: unknown, options: ResolveMarkersOptions = {}): unknown {
  if (typeof value === "string") {
    return readMarker(value);
  }
  if (Array.isArray(value)) {
    return mapElements(value, (item) => resolveMarkers(item, options), (resolved) => options.keepAbsent !== true && isAbsent(resolved));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      const resolved = resolveMarkers(entry, options);
      if (options.keepAbsent === true || !isAbsent(resolved)) {
        out[key] = resolved;
      }
    }
    return out;
  }
  return value;
}

/** What {@link readJsonCell} made of a cell. */
export type JsonCellResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string };

export interface ReadJsonCellOptions {
  /**
   * `"read"` (the default) resolves `#null`, `#notpresent` and their escapes in the value it returns. `"leave"` does not:
   * it returns them as written, with a quoted `"#null"` escaped so it stays the text, for a caller whose own final pass
   * reads markers once over a whole value (the HTTP steps' request).
   */
  readonly markers?: "read" | "leave";
}

/**
 * Reads a table cell as the value it stands for. A cell is, in this order:
 *
 * 1. `#null` (`null`) or `#notpresent` ({@link absent}); `\#null` and `\#notpresent` are those words as text;
 * 2. a JSON number (`200`), `true`, `false`, a JSON string in double quotes (`"200"` is the text 200), an object or an
 *    array, in which markers are read the same way;
 * 3. otherwise the text as written (`Flat White`, `yes`, `007`, `null`, `#fff`, an empty cell).
 *
 * It is JSON's own reading and not a guess: no words to booleans, no locales, no dates. An object, an array or a quoted
 * string that is not valid JSON is `{ ok: false }`, so a typo is not sent as text.
 */
export function readJsonCell(cell: string, options: ReadJsonCellOptions = {}): JsonCellResult {
  const text = cell.trim();
  const leave = options.markers === "leave";
  if (leave && MARKER_WORD.test(text)) {
    return { ok: true, value: text };
  }
  if (MARKER_WORD.test(text)) {
    return { ok: true, value: readMarker(text) };
  }
  if (text === "true" || text === "false" || JSON_NUMBER.test(text)) {
    return { ok: true, value: JSON.parse(text) as unknown };
  }
  const first = text[0];
  const last = text[text.length - 1];
  const opensObject = first === "{" || first === "[";
  const quoted = text.length >= 2 && first === '"' && last === '"';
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
  if (leave) {
    // A string in double quotes is that text, even `"#null"`, so the later pass must not read it: a string that is a marker, or a marker behind backslashes, gets one more.
    return { ok: true, value: typeof parsed === "string" && MARKER_WORD.test(parsed) ? `\\${parsed}` : parsed };
  }
  // A string in double quotes is that text, even `"#null"`; markers are read inside an object or an array.
  return { ok: true, value: typeof parsed === "string" ? parsed : resolveMarkers(parsed) };
}
