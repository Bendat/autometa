import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";

import { EnsureError, ensure, is } from "@autometa/assertions";
import { fromBase64 } from "../envelopes/payload";
import { MASK, type FieldCursor, type Masking } from "../masking";
import { ENCODED_MEMBERS, bytesAsText, maskBodyFields, maskEncoded, maskHeaderValue } from "../runner/redaction";

/*
 * The words of a failed comparison, with what a field or header mask hides left out of both sides (D-182). A matcher writes
 * `Expected:`, `Received:` and its diff from the values it was given, and only declared secrets can be found in that text
 * afterwards: a value hidden by name has to be hidden before the text is written. So the comparison is made again, of the
 * two sides as they may be shown.
 */

/** The matchers whose failure can be written again from two masked sides. */
export type Comparator = "toEqual" | "toStrictEqual" | "toMatchObject" | "toContain";

export interface Comparison {
  readonly matcher: Comparator;
  readonly actual: unknown;
  /** `actual` as a rendering shows it. */
  readonly shown: unknown;
  readonly expected: unknown;
  /** Where `actual` stands among the field masks: the root of its body when it is not said. */
  readonly at?: Place;
}

interface Place {
  readonly cursor: FieldCursor;
  readonly path: string;
}

interface Matching {
  readonly sample?: unknown;
  asymmetricMatch(other: unknown): boolean;
  toString(): string;
}

const isMatcher = (value: unknown): value is Matching =>
  typeof value === "object" && value !== null && typeof (value as Partial<Matching>).asymmetricMatch === "function";

const isPlain = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || isMatcher(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isContainer = (value: unknown): value is object => Array.isArray(value) || isPlain(value);

const member = (value: unknown, key: string | number): unknown =>
  isContainer(value) && Object.prototype.hasOwnProperty.call(value, key) ? (value as Record<string | number, unknown>)[key] : undefined;

const stepPath = (path: string, key: string | number): string => (typeof key === "number" ? `${path}[${key}]` : `${path}.${key}`);

/** A value that is nothing but a mask: `‹masked›`, or the name of a declared secret. */
const isWholeMask = (value: unknown): boolean => typeof value === "string" && /^‹[^›]*›$/.test(value);

/** `ensure(actual)[matcher](expected)`, for a matcher that is only known by name. */
const compare = (matcher: Comparator, actual: unknown, expected: unknown): void => {
  const chain = ensure(actual) as unknown as Record<Comparator, (value: unknown) => void>;
  chain[matcher](expected);
};

const fits = (actual: unknown, expected: unknown): boolean => {
  try {
    compare("toEqual", actual, expected);
    return true;
  } catch {
    return false;
  }
};

/** A matcher asked again about a value it was not written for: one that throws does not accept it. */
const accepts = (matcher: Matching, value: unknown): boolean => {
  try {
    return matcher.asymmetricMatch(value);
  } catch {
    return false;
  }
};

/** An expected value at a place a mask names: the mask, or a matcher that says nothing but the kind of value it wants. */
function hidden(expected: unknown, actual: unknown): unknown {
  if (!isMatcher(expected)) {
    return MASK;
  }
  const { sample } = expected;
  const quotes = typeof sample === "string" || isContainer(sample);
  return quotes || accepts(expected, actual) ? MASK : expected;
}

/**
 * The expected side as it may be shown, read beside what was received (`actual`) and how that is shown (`shown`). The
 * places where the two sides differ only in what may not be shown go to `differs`. `expected` itself when nothing in it
 * changes.
 */
function maskSide(
  expected: unknown,
  actual: unknown,
  shown: unknown,
  at: Place,
  key: string | undefined,
  masking: Masking,
  differs: Set<string>
): unknown {
  if (expected === undefined) {
    return expected;
  }
  const told = (result: unknown): unknown => {
    const changed = result !== expected || shown !== actual;
    if (changed && actual !== undefined && !fits(actual, expected) && fits(shown, result)) {
      differs.add(at.path);
    }
    return result;
  };
  if (key !== undefined && at.cursor.decision === "masked") {
    return told(hidden(expected, actual));
  }
  const inside = (part: unknown, of: unknown, shownOf: unknown, name: string | number): unknown =>
    // An array adds no segment to a mask's path, so its items stand where the array does.
    maskSide(
      part,
      of,
      shownOf,
      typeof name === "number" ? { cursor: at.cursor, path: stepPath(at.path, name) } : { cursor: at.cursor.child(name), path: stepPath(at.path, name) },
      typeof name === "number" ? key : name,
      masking,
      differs
    );

  if (shown !== actual && isWholeMask(shown)) {
    // Expected and received alike: what shows for the one shows for the other, so it is no part of the difference.
    return told(fits(actual, expected) ? shown : MASK);
  }
  if (isMatcher(expected)) {
    const kind = expected.toString();
    if (kind === "ObjectContaining") {
      const sample = maskSide(expected.sample, actual, shown, at, key, masking, differs);
      return sample === expected.sample ? expected : is.objectContaining(sample as object);
    }
    if (kind === "ArrayContaining") {
      // Its items stand for any of the received ones, so none is read beside one of them.
      const items = expected.sample as readonly unknown[];
      const masked = items.map((item, index) => inside(item, undefined, undefined, index));
      return masked.some((item, index) => item !== items[index]) ? is.arrayContaining(masked) : expected;
    }
    // A matcher the received value fits is no part of the difference, whatever masking makes of that value.
    return !isDeepStrictEqual(shown, actual) && accepts(expected, actual) ? shown : told(expected);
  }
  if (Array.isArray(expected)) {
    const masked = expected.map((part, index) => inside(part, member(actual, index), member(shown, index), index));
    return masked.some((part, index) => part !== expected[index]) ? masked : expected;
  }
  if (isPlain(expected)) {
    const entries = Object.entries(expected).map(([name, part]) => [name, inside(part, member(actual, name), member(shown, name), name)] as const);
    return entries.some(([name, part]) => part !== expected[name]) ? Object.fromEntries(entries) : expected;
  }
  if (typeof expected !== "string") {
    return told(expected);
  }
  return told(key !== undefined && ENCODED_MEMBERS.has(key) ? maskEncoded(expected, masking) : maskBodyFields(expected, masking));
}

/** The first block of a matcher's message: the call and the verdict, with no value in it. */
const headerOf = (message: string): string => message.split("\n\n", 1)[0] ?? "";

const differenceNote = (differs: ReadonlySet<string>, what = "field"): string =>
  `a masked ${what} differs${differs.size > 0 ? `: ${[...differs].join(", ")}` : ""}`;

/** The failure of `matcher` on two sides as they may be shown, with `note` for what that leaves unsaid. */
function writtenAgain(error: Error, matcher: Comparator, shown: unknown, expected: unknown, note: string | undefined, what = "field"): string {
  try {
    compare(matcher, shown, expected);
  } catch (again) {
    const message = (again as Error).message;
    return note === undefined ? message : `${message}\n\n${note}`;
  }
  return `${headerOf(error.message)}\n\n${note ?? `a masked ${what} differs`}`;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The words of a failed comparison of a body, a payload or attributes, with what the field masks hide left out. */
export function maskedComparison(error: unknown, comparison: Comparison, masking: Masking): string {
  if (!(error instanceof EnsureError)) {
    return messageOf(error);
  }
  const { matcher, actual, shown, expected } = comparison;
  const differs = new Set<string>();
  const at = comparison.at ?? { cursor: masking.fieldRoot(), path: "$" };
  let masked: unknown;
  if (matcher === "toContain") {
    // A part of a text: it has no fields to mask, only values the text holds.
    masked = scrub(String(expected), hiddenValues(actual, shown));
  } else {
    masked = maskSide(expected, actual, shown, at, undefined, masking, differs);
  }
  if (masked === expected && shown === actual) {
    return error.message;
  }
  return writtenAgain(error, matcher, shown, masked, differs.size > 0 ? differenceNote(differs) : undefined);
}

/** The words of a failed comparison of one header, with a masked header's value left out of both sides. */
export function maskedHeaderComparison(
  error: unknown,
  name: string,
  value: unknown,
  expected: unknown,
  masking: Masking,
  wrap: (value: unknown) => unknown = (given) => given
): string {
  if (!(error instanceof EnsureError)) {
    return messageOf(error);
  }
  const lower = name.trim().toLowerCase();
  const shown = typeof value === "string" ? maskHeaderValue(lower, value, masking) : value;
  const named = masking.header(lower) === "masked";
  let masked = expected;
  if (typeof expected === "string") {
    const written = maskHeaderValue(lower, expected, masking);
    masked = named && written === expected && expected !== "" ? MASK : written;
  } else if (named && isMatcher(expected)) {
    masked = hidden(expected, value);
  }
  if (isMatcher(masked) && shown !== value && accepts(masked, value)) {
    masked = shown;
  }
  if (masked === expected && shown === value) {
    return error.message;
  }
  const differs = value !== undefined && !fits(value, expected) && fits(shown, masked) ? new Set([lower]) : new Set<string>();
  return writtenAgain(error, "toEqual", wrap(shown), wrap(masked), differs.size > 0 ? differenceNote(differs, "header") : undefined, "header");
}

/** A value of an exchange that a mask hides, and where it is. */
export interface Hidden {
  readonly path: string;
  readonly value: string | number;
}

const parsedJson = (text: string): unknown => {
  const start = text.trimStart()[0];
  if (start !== "{" && start !== "[") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const decodedText = (encoded: unknown): string | undefined => {
  const bytes = typeof encoded === "string" ? fromBase64(encoded) : undefined;
  return bytes === undefined ? undefined : bytesAsText(bytes);
};

/** Every text and number under `value`. */
function valuesUnder(value: unknown, path: string, found: Hidden[]): void {
  if (typeof value === "string" || typeof value === "number") {
    found.push({ path, value });
  } else if (Array.isArray(value)) {
    value.forEach((part, index) => valuesUnder(part, stepPath(path, index), found));
  } else if (isPlain(value)) {
    for (const [name, part] of Object.entries(value)) valuesUnder(part, stepPath(path, name), found);
  }
}

/** What `actual` holds that `shown` does not, part by part. */
export function hiddenValues(actual: unknown, shown: unknown, path = "$", found: Hidden[] = [], key?: string): readonly Hidden[] {
  if (actual === shown || isDeepStrictEqual(actual, shown)) {
    return found;
  }
  if (isContainer(actual) && isContainer(shown)) {
    const list = Array.isArray(actual);
    for (const [name, part] of Object.entries(actual)) {
      const at = list ? Number(name) : name;
      hiddenValues(part, member(shown, at), stepPath(path, at), found, name);
    }
    return found;
  }
  const given = bytesAsText(actual) ?? actual;
  if (typeof given === "string") {
    // JSON as text, and base64 under `data`, are read, so that what is hidden is the value inside and not the whole.
    const encoded = key !== undefined && ENCODED_MEMBERS.has(key);
    const inner = parsedJson(given) ?? (encoded ? parsedJson(decodedText(given) ?? "") : undefined);
    const left = typeof shown === "string" ? shown : bytesAsText(shown);
    const shownInner = left === undefined ? undefined : (parsedJson(left) ?? (encoded ? parsedJson(decodedText(left) ?? "") : undefined));
    if (inner !== undefined && shownInner !== undefined) {
      return hiddenValues(inner, shownInner, path, found);
    }
  }
  valuesUnder(given, path, found);
  return found;
}

/** A header's value and its parts (`Bearer <token>`, `name=value; Path=/`) that its shown form does not hold. */
export function hiddenHeaders(headers: Readonly<Record<string, unknown>>, masking: Masking): readonly Hidden[] {
  return Object.entries(headers).flatMap(([name, value]) => {
    if (typeof value !== "string") return [];
    const shown = maskHeaderValue(name, value, masking);
    if (shown === value) return [];
    const parts = [value, ...value.split(/[\s;,=]+/)].filter((part) => part !== "" && !shown.includes(part));
    return parts.map((part) => ({ path: name.toLowerCase(), value: part }));
  });
}

/** Shorter values are too common in a failure's own words to be replaced wherever they appear. */
const SHORTEST_SCRUBBED = 3;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text with every hidden value in it replaced: for words no comparison of ours wrote. */
export function scrub(text: string, values: readonly Hidden[]): string {
  const written = new Set<string>();
  const numbers = new Set<string>();
  for (const { value } of values) {
    if (typeof value === "number") {
      numbers.add(String(value));
      continue;
    }
    // A matcher may write a text as it is, quoted as JSON, or one line at a time in a diff.
    for (const line of [value, ...value.split("\n")]) {
      for (const form of [line, JSON.stringify(line).slice(1, -1), line.replace(/["\\]/g, "\\$&")]) {
        if (form.trim().length >= SHORTEST_SCRUBBED) written.add(form);
      }
    }
  }
  // Colour codes would split a value, so they go where something is replaced.
  const plain = stripVTControlCharacters(text);
  let result = [...written].sort((a, b) => b.length - a.length).reduce((out, form) => out.split(form).join(MASK), plain);
  for (const number of numbers) {
    if (number.length >= SHORTEST_SCRUBBED) {
      // Not a part of a longer number; a full stop after it ends a sentence.
      result = result.replace(new RegExp(`(?<!\\w|\\d\\.)${escaped(number)}(?!\\w|\\.\\d)`, "g"), MASK);
    }
  }
  return result === plain ? text : result;
}

/** Something of an exchange that a custom check can compare, and how it is shown. */
export interface Readable {
  readonly actual: unknown;
  readonly shown: unknown;
}

/** Where `target` is in `actual`, found by identity, and what stands there in `shown`. */
function locate(
  actual: unknown,
  shown: unknown,
  target: object,
  at: Place,
  seen: Set<unknown> = new Set()
): (Readable & { readonly at: Place }) | undefined {
  if (actual === target) return { actual, shown, at };
  if (!isContainer(actual) || seen.has(actual)) return undefined;
  seen.add(actual);
  const list = Array.isArray(actual);
  for (const [name, part] of Object.entries(actual)) {
    const key = list ? Number(name) : name;
    const found = locate(part, member(shown, key), target, { cursor: list ? at.cursor : at.cursor.child(name), path: stepPath(at.path, key) }, seen);
    if (found !== undefined) return found;
  }
  return undefined;
}

const COMPARATORS: ReadonlySet<string> = new Set<Comparator>(["toEqual", "toStrictEqual", "toMatchObject"]);

/**
 * The words of a failed custom check. Its own code made the comparison, so what it compared is looked for in the
 * exchange: a value or a part of a body that a mask hides is not quoted, and every other hidden value is taken out of
 * whatever the check wrote.
 */
export function maskedCheckFailure(
  error: unknown,
  readable: readonly Readable[],
  headers: readonly Hidden[],
  masking: Masking
): string {
  const found: Hidden[] = [];
  for (const { actual, shown } of readable) hiddenValues(actual, shown, "$", found);
  const values = [...found, ...headers];
  if (values.length === 0) {
    return messageOf(error);
  }
  if (error instanceof EnsureError) {
    const compared = error.actual;
    const header = headerOf(error.message);
    // A negated matcher says its subject was expected "not to" do what it names.
    const negated = /\bnot to\b/.test(header);
    const note = (paths: readonly string[]): string =>
      `${negated ? "a masked field was compared" : "a masked field differs"}: ${[...new Set(paths)].join(", ")}`;
    if (typeof compared === "string" || typeof compared === "number") {
      const matching = values.filter((entry) => Object.is(entry.value, compared));
      if (matching.length > 0) {
        return `${header}\n\n${note(matching.map((entry) => entry.path))}`;
      }
    } else if (typeof compared === "object" && compared !== null) {
      for (const { actual, shown } of readable) {
        const place = locate(actual, shown, compared, { cursor: masking.fieldRoot(), path: "$" });
        if (place === undefined || place.shown === place.actual) continue;
        if (COMPARATORS.has(error.matcher) && !negated && error.expected !== undefined) {
          const comparison = { matcher: error.matcher as Comparator, actual: place.actual, shown: place.shown, at: place.at };
          return scrub(maskedComparison(error, { ...comparison, expected: error.expected }, masking), values);
        }
        return `${header}\n\n${note(hiddenValues(place.actual, place.shown, place.at.path).map((entry) => entry.path))}`;
      }
    }
  }
  return scrub(messageOf(error), values);
}
