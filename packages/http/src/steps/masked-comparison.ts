import { inspect, isDeepStrictEqual, stripVTControlCharacters } from "node:util";

import { EnsureError, ensure, is } from "@autometa/assertions";
import { columnPaths, unrecorded } from "@autometa/assertions/internal";
import { fromBase64 } from "../envelopes/payload";
import { expectedValues, propertyKeys, type Expected } from "./expected-net";
import { failureWords } from "./held-failures";
import { MASK, type Masking } from "../masking";
import { ENCODED_MEMBERS, bytesAsText, maskBodyFields, maskEncoded, maskHeaderValue } from "../masked/redaction";
import "../runner/env-redaction";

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
  /**
   * The step this comparison is: `matches` or `contains`, whose expected side holds placeholders. Its failure is headed so,
   * and diffs only what the placeholders did not accept. Without it the failure is the matcher's own.
   */
  readonly step?: "matches" | "contains";
}

/** What a walk asks of the place it is at, in a body or among headers: whether a mask names it, and what is under a key. */
interface Cursor {
  readonly decision: string;
  child(name: string): Cursor;
}

interface Place {
  readonly cursor: Cursor;
  readonly path: string;
}

const PLAIN: Cursor = { decision: "plain", child: () => PLAIN };
/** Everything under a masked place is hidden with it. */
const MASKED: Cursor = { decision: "masked", child: () => MASKED };

/** The places of an object of headers: each key is a header's name, which the header masks decide. */
const headerCursor = (masking: Masking): Cursor => ({
  decision: "plain",
  child: (name) => ({ decision: masking.header(name), child: () => PLAIN }),
});

/** The parts of a response, a request or a message that hold a body of fields. */
const BODY_PARTS: ReadonlySet<string> = new Set(["data", "payload", "attributes"]);
/** The parts of a whole response or message that are exchanges of their own. */
const EXCHANGE_PARTS: ReadonlySet<string> = new Set(["request", "message"]);

/** The places of a whole response, request or message: its bodies by the field masks, its headers by the header masks. */
const exchangeCursor = (masking: Masking): Cursor => ({
  decision: "plain",
  child: (name) => {
    if (name === "headers") return headerCursor(masking);
    if (BODY_PARTS.has(name)) return masking.fieldRoot();
    return EXCHANGE_PARTS.has(name) ? exchangeCursor(masking) : PLAIN;
  },
});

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
  // Asked again only to write the failure or to see what fits: not an assertion of the step's, so not recorded.
  unrecorded(() => {
    const chain = ensure(actual) as unknown as Record<Comparator, (value: unknown) => void>;
    chain[matcher](expected);
  });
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

/** The matchers that say only what kind of value they want, and nothing a test expected. */
const KIND_ONLY: ReadonlySet<string> = new Set([
  "Any",
  "Anything",
  "Present",
  "Absent",
  "Ignored",
  "PlainObject",
  "ToBeUUID",
  "ToBeEmail",
  "ToBeURL",
  "ToBeJSON",
  "[Circular]",
]);
/** The matchers that say no more than the matcher they are made of. */
const WRAPPING: ReadonlySet<string> = new Set(["Optional", "Nullable", "ArrayOf"]);

const saysOnlyKind = (matcher: Matching): boolean => {
  const kind = matcher.toString();
  const { sample } = matcher;
  return KIND_ONLY.has(kind) || (WRAPPING.has(kind) && (sample === undefined || (isMatcher(sample) && saysOnlyKind(sample))));
};

/**
 * An expected value at a place a mask names, whatever its form: the mask. A marker that names only a kind of value stays
 * where the received value is not of that kind, as that says why the check failed and quotes nothing.
 */
const hidden = (expected: unknown, actual: unknown): unknown =>
  isMatcher(expected) && saysOnlyKind(expected) && !accepts(expected, actual) ? expected : MASK;

/** A value with parts of its own to walk: a list, an object, a map, a set, an instance of a class. */
const holdsParts = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !isMatcher(value) && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer);

/** `value` with each of its parts put through `part`, by its key or its place in a list; `value` itself when none changes. */
function withParts(value: object, part: (inner: unknown, name: string | number) => unknown): unknown {
  const entries: (readonly [unknown, unknown, string | number])[] = Array.isArray(value)
    ? value.map((inner, at) => [at, inner, at] as const)
    : value instanceof Set
      ? [...value].map((inner, at) => [at, inner, at] as const)
      : value instanceof Map
        ? [...value].map(([key, inner]) => [key, inner, String(key)] as const)
        : Object.entries(value).map(([key, inner]) => [key, inner, key] as const);
  const made = entries.map(([key, inner, name]) => [key, part(inner, name)] as const);
  if (made.every(([, inner], at) => inner === entries[at]?.[1])) return value;
  const items = made.map(([, inner]) => inner);
  if (Array.isArray(value)) return items;
  if (value instanceof Set) return new Set(items);
  return value instanceof Map ? new Map(made) : Object.fromEntries(made as readonly (readonly [string, unknown])[]);
}

/** How an `is.objectContaining` or `is.arrayContaining` is made again around another sample. */
const rebuilding = (value: Matching): ((sample: never) => unknown) | undefined => {
  const kind = value.toString();
  return kind === "ObjectContaining" ? is.objectContaining : kind === "ArrayContaining" ? is.arrayContaining : undefined;
};

/** A reference back to something that holds it, printed as the assertion library prints one. */
const CIRCULAR = Object.freeze({
  $$typeof: Symbol.for("jest.asymmetricMatcher"),
  asymmetricMatch: () => false,
  toString: () => "[Circular]",
  toAsymmetricMatcher: () => "[Circular]",
});

/** The expected side with its cycles cut, so that a walk of it ends; the value itself when it has none. */
function withoutCycles(value: unknown, ancestors: Set<unknown> = new Set()): unknown {
  const matcher = isMatcher(value) ? value : undefined;
  const sample = matcher?.sample;
  if (!holdsParts(matcher === undefined ? value : sample) && !isMatcher(sample)) return value;
  if (ancestors.has(value) || (matcher !== undefined && ancestors.has(sample))) return CIRCULAR;
  ancestors.add(value);
  try {
    if (matcher === undefined) return withParts(value as object, (part) => withoutCycles(part, ancestors));
    const cut = withoutCycles(sample, ancestors);
    // A matcher that cannot be made again around the cut sample is not written at all.
    return cut === sample ? value : (rebuilding(matcher)?.(cut as never) ?? MASK);
  } finally {
    ancestors.delete(value);
  }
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
  if (at.path !== "$" && at.cursor.decision === "masked") {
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
    // Any other matcher made of values (`arrayOf`, `nullable`, a negated `containing`) cannot be made again around masked
    // ones, so it is not written where one of them would be. A schema's sample is the schema, not an expected value.
    const { sample } = expected;
    if (!kind.endsWith("Schema") && (isMatcher(sample) || holdsParts(sample))) {
      if (maskSide(sample, undefined, undefined, at, key, masking, differs) !== sample) return told(MASK);
    }
    // A matcher the received value fits is no part of the difference, whatever masking makes of that value.
    return !isDeepStrictEqual(shown, actual) && accepts(expected, actual) ? shown : told(expected);
  }
  if (holdsParts(expected)) {
    // The printer writes what `toJSON` gives, where there is one.
    const { toJSON } = expected as { toJSON?: unknown };
    if (typeof toJSON === "function") {
      const written = toJSON.call(expected) as unknown;
      const masked = maskSide(written, actual, shown, at, key, masking, differs);
      return masked === written ? expected : masked;
    }
    return withParts(expected, (part, name) => inside(part, member(actual, name), member(shown, name), name));
  }
  if (typeof expected !== "string") {
    return told(expected);
  }
  return told(key !== undefined && ENCODED_MEMBERS.has(key) ? maskEncoded(expected, masking) : maskBodyFields(expected, masking));
}

/**
 * `expected` with each placeholder that accepts what stands beside it in `actual` replaced by that value, so that a diff
 * shows only what was not accepted. A placeholder that refuses its value stays as it is written.
 */
function accepted(expected: unknown, actual: unknown): unknown {
  if (isMatcher(expected)) {
    if (accepts(expected, actual)) return actual;
    const kind = expected.toString();
    if (kind === "ObjectContaining" && isPlain(actual)) {
      // What it does not name is not part of the difference, so it is written as it was received.
      return { ...actual, ...acceptedEntries(expected.sample as Record<string, unknown>, actual) };
    }
    if (kind === "ArrayContaining" && Array.isArray(actual)) {
      return acceptedItems(expected.sample as readonly unknown[], actual);
    }
    return expected;
  }
  if (Array.isArray(expected) && Array.isArray(actual)) {
    return expected.map((item, index) => (index < actual.length ? accepted(item, actual[index]) : item));
  }
  return isPlain(expected) && isPlain(actual) ? acceptedEntries(expected, actual) : expected;
}

/** The entries of `expected` read beside `actual`'s. A key that is not there, and need not be, is not written. */
function acceptedEntries(expected: Record<string, unknown>, actual: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(expected).flatMap(([name, part]) => {
      if (Object.prototype.hasOwnProperty.call(actual, name)) return [[name, accepted(part, actual[name])] as const];
      return isMatcher(part) && accepts(part, undefined) ? [] : [[name, part] as const];
    })
  );
}

/**
 * The list an `arrayContaining` is diffed as: the received one, where each item that none of them fits takes the place of
 * the received item most like it, or else is added.
 */
function acceptedItems(expected: readonly unknown[], actual: readonly unknown[]): readonly unknown[] {
  const taken = new Set<number>();
  const missing = expected.filter((item) => {
    const index = actual.findIndex((received) => fits(received, item));
    if (index >= 0) taken.add(index);
    return index < 0;
  });
  const written = [...actual];
  for (const item of missing) {
    const sample = isMatcher(item) ? item.sample : item;
    let best = -1;
    let most = 0;
    for (const [index, received] of actual.entries()) {
      if (taken.has(index) || !isPlain(sample) || !isPlain(received)) continue;
      const alike = Object.keys(sample).filter((name) => fits(received[name], sample[name])).length;
      if (alike > most) {
        best = index;
        most = alike;
      }
    }
    if (best < 0) {
      written.push(item);
    } else {
      taken.add(best);
      written[best] = accepted(item, actual[best]);
    }
  }
  return written;
}

/** The first block of a failed `matches` or `contains` step, in place of the matcher's `toEqual`. */
const STEP_HEADINGS = {
  matches: "matches(expected)\nExpected the received value to match",
  contains: "contains(expected)\nExpected the received value to contain the expected values",
} as const;

const headed = (message: string, heading: string | undefined): string =>
  heading === undefined ? message : [heading, ...message.split("\n\n").slice(1)].join("\n\n");

/** The first block of a matcher's message: the call and the verdict, with no value in it. */
const headerOf = (message: string): string => message.split("\n\n", 1)[0] ?? "";

const differenceNote = (differs: ReadonlySet<string>, what = "field"): string =>
  `a masked ${what} differs${differs.size > 0 ? `: ${[...differs].join(", ")}` : ""}`;

/** The failure of `matcher` on two sides as they may be shown, with `note` for what that leaves unsaid. */
function writtenAgain(
  error: Error,
  matcher: Comparator,
  shown: unknown,
  expected: unknown,
  note: string | undefined,
  what = "field",
  heading?: string
): string {
  try {
    compare(matcher, shown, expected);
  } catch (again) {
    // A matcher that throws on a masked value has not failed a comparison: its words are not the failure's.
    if (!(again instanceof EnsureError)) throw again;
    const words = headed(again.message, heading);
    return note === undefined ? words : `${words}\n\n${note}`;
  }
  return `${heading ?? headerOf(error.message)}\n\n${note ?? `a masked ${what} differs`}`;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Masking never takes the place of the failure it masks: where its words cannot be written, the failure stands as it was,
 * less whatever of `hidden` can still be taken out of it.
 */
function orAsItWas(error: unknown, hidden: () => readonly Hidden[], write: () => string): string {
  try {
    return write();
  } catch {
    try {
      return scrub(messageOf(error), hidden());
    } catch {
      return messageOf(error);
    }
  }
}

/** The last pass over a failed check's words: what it expected under a key a mask could name is taken out of them. */
function netted(words: string, error: unknown, masking: Masking, also: () => readonly Expected[] = () => []): string {
  try {
    return scrub(words, expectedValues(error, masking, also()));
  } catch {
    // Masking never takes the place of the failure it masks.
    return words;
  }
}

/** The words of a failed comparison of a body, a payload or attributes, with what the field masks hide left out. */
export function maskedComparison(error: unknown, comparison: () => Comparison, masking: Masking): string {
  const hidden = (): readonly Hidden[] => {
    const { actual, shown } = comparison();
    return hiddenValues(actual, shown);
  };
  const words = orAsItWas(error, hidden, () =>
    error instanceof EnsureError ? comparisonAgain(error, comparison(), masking) : messageOf(error)
  );
  return netted(words, error, masking, () => [{ keys: [], value: comparison().expected }]);
}

function comparisonAgain(error: EnsureError, comparison: Comparison, masking: Masking): string {
  const { matcher, actual, shown, expected } = comparison;
  const differs = new Set<string>();
  const at = comparison.at ?? { cursor: masking.fieldRoot(), path: "$" };
  let written: unknown = expected;
  let masked: unknown;
  if (matcher === "toContain") {
    // A part of a text: its fields show only where it is JSON of its own, and otherwise only the values the text holds.
    masked = scrub(String(maskBodyFields(expected, masking)), hiddenValues(actual, shown));
  } else {
    written = withoutCycles(expected);
    if (comparison.step !== undefined) {
      const narrowed = accepted(written, actual);
      // What fits the received value cannot say why it failed, so the sides stay as they were written.
      if (!fits(actual, narrowed)) written = narrowed;
    }
    masked = maskSide(written, actual, shown, at, undefined, masking, differs);
  }
  const heading = comparison.step === undefined || matcher === "toContain" ? undefined : STEP_HEADINGS[comparison.step];
  if (masked === expected && shown === actual) {
    return headed(error.message, heading);
  }
  return writtenAgain(error, matcher, shown, masked, differs.size > 0 ? differenceNote(differs) : undefined, "field", heading);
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
  const lower = name.trim().toLowerCase();
  const words = orAsItWas(error, () => hiddenHeaders({ [lower]: value }, masking), () =>
    error instanceof EnsureError ? headerAgain(error, lower, value, expected, masking, wrap) : messageOf(error)
  );
  return netted(words, error, masking, () => [{ keys: ["headers", lower], value: expected }]);
}

/** A header's expected side as it may be shown, beside the received value and how that is shown. */
function shownHeaderExpected(lower: string, value: unknown, shown: unknown, expected: unknown, masking: Masking): unknown {
  const named = masking.header(lower) === "masked";
  let masked = expected;
  if (named && isMatcher(expected)) {
    masked = hidden(expected, value);
  } else if (named) {
    // At a masked header nothing expected is written but what shows for the header itself.
    masked = typeof expected === "string" && maskHeaderValue(lower, expected, masking) === shown ? shown : MASK;
  } else if (typeof expected === "string") {
    masked = maskHeaderValue(lower, expected, masking);
  }
  return isMatcher(masked) && shown !== value && accepts(masked, value) ? shown : masked;
}

/** Both sides of a header comparison as they may be shown. */
export function shownHeaderSides(
  name: string,
  value: unknown,
  expected: unknown,
  masking: Masking
): { readonly actual: unknown; readonly expected: unknown } {
  const lower = name.trim().toLowerCase();
  const shown = typeof value === "string" ? maskHeaderValue(lower, value, masking) : value;
  return { actual: shown, expected: shownHeaderExpected(lower, value, shown, expected, masking) };
}

/** The expected side of a body, payload or attributes comparison as it may be shown. */
export function shownExpected({ matcher, actual, shown, expected, at }: Comparison, masking: Masking): unknown {
  if (matcher === "toContain") {
    // A part of a text: its fields show only where it is JSON of its own, and otherwise only the values the text holds.
    return scrub(String(maskBodyFields(expected, masking)), hiddenValues(actual, shown));
  }
  const place = at ?? { cursor: masking.fieldRoot(), path: "$" };
  return maskSide(withoutCycles(expected), actual, shown, place, undefined, masking, new Set());
}

function headerAgain(
  error: EnsureError,
  lower: string,
  value: unknown,
  expected: unknown,
  masking: Masking,
  wrap: (value: unknown) => unknown
): string {
  const shown = typeof value === "string" ? maskHeaderValue(lower, value, masking) : value;
  const masked = shownHeaderExpected(lower, value, shown, expected, masking);
  if (masked === expected && shown === value) {
    return error.message;
  }
  const differs = value !== undefined && !fits(value, expected) && fits(shown, masked) ? new Set([lower]) : new Set<string>();
  return writtenAgain(error, "toEqual", wrap(shown), wrap(masked), differs.size > 0 ? differenceNote(differs, "header") : undefined, "header");
}

const COMPARATORS: ReadonlySet<string> = new Set<Comparator>(["toEqual", "toStrictEqual", "toMatchObject"]);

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
function valuesUnder(value: unknown, path: string, found: Hidden[], ancestors: Set<unknown>): void {
  if (typeof value === "string" || typeof value === "number") {
    found.push({ path, value });
  } else if (isContainer(value) && !ancestors.has(value)) {
    ancestors.add(value);
    const list = Array.isArray(value);
    for (const [name, part] of Object.entries(value)) valuesUnder(part, stepPath(path, list ? Number(name) : name), found, ancestors);
    ancestors.delete(value);
  }
}

/** What `actual` holds that `shown` does not, part by part. */
export function hiddenValues(
  actual: unknown,
  shown: unknown,
  path = "$",
  found: Hidden[] = [],
  key?: string,
  ancestors: Set<unknown> = new Set()
): readonly Hidden[] {
  if (actual === shown || isDeepStrictEqual(actual, shown)) {
    return found;
  }
  if (isContainer(actual) && isContainer(shown)) {
    if (ancestors.has(actual)) return found;
    ancestors.add(actual);
    const list = Array.isArray(actual);
    for (const [name, part] of Object.entries(actual)) {
      const at = list ? Number(name) : name;
      hiddenValues(part, member(shown, at), stepPath(path, at), found, name, ancestors);
    }
    ancestors.delete(actual);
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
  valuesUnder(given, path, found, ancestors);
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

/** Something of an exchange that a custom check can hold and compare. */
export interface Readable {
  /** What the check is given: it is found in what the check compared by identity. */
  readonly target: unknown;
  /** `target` by its parts: itself, but for a whole response, request or message. */
  readonly actual: unknown;
  /** `actual` as it is shown. */
  readonly shown: unknown;
  readonly kind: "body" | "headers" | "whole";
  readonly masking: Masking;
}

/** What a custom check could have compared. */
export interface Exchanged {
  readonly readable: readonly Readable[];
  readonly headers: readonly Hidden[];
  /** A response the check read for itself, taken into the exchange; `undefined` for any other value. */
  readonly read?: (value: unknown) => Readable | undefined;
}

const hiddenIn = ({ readable, headers }: Exchanged): readonly Hidden[] => {
  const found: Hidden[] = [];
  for (const { actual, shown, kind } of readable) {
    if (kind === "body") hiddenValues(actual, shown, "$", found);
  }
  return [...found, ...headers];
};

/** What a check compared, found in the exchange. */
interface Found {
  readonly actual: unknown;
  readonly shown: unknown;
  readonly at: Place;
  readonly kind: Readable["kind"];
}

const cursorOf: Record<Readable["kind"], (masking: Masking) => Cursor> = {
  body: (masking) => masking.fieldRoot(),
  headers: headerCursor,
  whole: exchangeCursor,
};

/** Where `target` is inside `actual`, found by identity, and what stands there in `shown`. */
function locate(actual: unknown, shown: unknown, target: object, at: Place, seen: Set<unknown> = new Set()): Omit<Found, "kind"> | undefined {
  if (actual === target) return { actual, shown, at };
  if (!isContainer(actual) || seen.has(actual)) return undefined;
  seen.add(actual);
  const list = Array.isArray(actual);
  for (const [name, part] of Object.entries(actual)) {
    const key = list ? Number(name) : name;
    const child = list ? at.cursor : at.cursor.child(name);
    const cursor = child.decision === "masked" ? MASKED : child;
    const found = locate(part, member(shown, key), target, { cursor, path: stepPath(at.path, key) }, seen);
    if (found !== undefined) return found;
  }
  return undefined;
}

function find(readable: readonly Readable[], compared: unknown): Found | undefined {
  if (typeof compared !== "object" || compared === null) return undefined;
  const given = readable.find(({ target }) => target === compared);
  if (given !== undefined) {
    const { actual, shown, kind, masking } = given;
    return { actual, shown, kind, at: { cursor: cursorOf[kind](masking), path: "$" } };
  }
  for (const { actual, shown, kind, masking } of readable) {
    if (kind !== "body") continue;
    const found = locate(actual, shown, compared, { cursor: masking.fieldRoot(), path: "$" });
    if (found !== undefined) return { ...found, kind };
  }
  return undefined;
}

/** Whether `expected`, read at `at`, holds something a mask names, whatever was received there and if nothing was. */
const expectsHidden = (expected: unknown, at: Place, masking: Masking): boolean => {
  const written = withoutCycles(expected);
  return maskSide(written, undefined, undefined, at, undefined, masking, new Set()) !== written;
};

const firstLine = (text: string): string => text.split("\n", 1)[0] ?? "";

/** Where the values that `value` is made of stood, for those of them that a mask hides. */
function takenFrom(value: unknown, values: readonly Hidden[], seen: Set<unknown> = new Set()): readonly string[] {
  if (typeof value === "string" || typeof value === "number") {
    // As in text, a value too short to tell from another is left.
    return String(value).length < SHORTEST_SCRUBBED ? [] : values.filter((entry) => Object.is(entry.value, value)).map((entry) => entry.path);
  }
  if (!holdsParts(value) || seen.has(value)) return [];
  seen.add(value);
  const parts = value instanceof Map || value instanceof Set ? [...value.values()] : Object.values(value);
  return parts.flatMap((part) => takenFrom(part, values, seen));
}

/** The library's own opening of a failure, which names the call and says what was expected of it, and no value. */
const BUILT_IN_CALL = "ensure(received)";

const openingOf = (error: EnsureError, named: readonly string[]): string =>
  error.message.startsWith(BUILT_IN_CALL)
    ? headerOf(error.message)
    : // A node's matcher writes its arguments into its call, and its verdict in words of its own.
      `${BUILT_IN_CALL}.${error.matcher}(expected)\n${
        named.length > 0 ? `The check of ${named.join(", ")}, which a mask names, did not pass` : "The check did not pass"
      }`;

/** Whether a mask may hide a field that `name` can stand for: as a table's column it reads more than itself. */
const mayHide = (name: string, masking: Masking): boolean =>
  columnPaths(name)
    .flat()
    .some((field) => field !== "" && masking.mayName(field));

/** The fields and headers a mask may hide that `text` names: as keys, as quoted words or paths, or as table headings. */
function maskedNames(text: string, masking: Masking): readonly string[] {
  const keys = [...text.matchAll(/([\w$-]+)['"]?\s*:/g)].map((found) => found[1] as string);
  const quoted = [...text.matchAll(/['"]([^'"\n]*)['"]/g)].map((found) => found[1] as string);
  const headings = text.split("\n").flatMap((line) => (/^\s*(?:[+-]\s+)?\|/.test(line) ? line.split("|") : []));
  const words = [...keys, ...[...quoted, ...headings].flatMap((word) => [word, ...word.split(/[.[\]]/)])].map((word) => word.trim());
  return [...new Set(words.filter((word) => word !== "" && (mayHide(word, masking) || masking.header(word) === "masked")))];
}

/** A value by the names of its own keys and nothing else: its fields, and the headers it may be. */
function maskedByName(value: unknown, masking: Masking): unknown {
  const shown = maskBodyFields(value, masking);
  if (!isPlain(shown)) return shown;
  const entries = Object.entries(shown).map(([name, part]) => [name, masking.header(name) === "masked" ? MASK : part] as const);
  return entries.some(([name, part]) => part !== shown[name]) ? Object.fromEntries(entries) : shown;
}

/**
 * A value the exchange does not hold, built by the check or read again by it, where a mask names something in it: it has
 * no place in a body, so it is judged by its own keys.
 */
function unseen(value: unknown, masking: Masking): Found | undefined {
  if (!holdsParts(value)) return undefined;
  const shown = maskedByName(value, masking);
  return isDeepStrictEqual(shown, value) ? undefined : { actual: value, shown, kind: "body", at: { cursor: masking.fieldRoot(), path: "$" } };
}

/** Where a `toHaveProperty` read, from where its subject stands. Everything under a masked place on the way is masked. */
function readAt(error: EnsureError, from: Place): Place {
  return propertyKeys(error).reduce(
    (at, key) => ({ cursor: at.cursor.decision === "masked" ? MASKED : at.cursor.child(key), path: stepPath(at.path, key) }),
    from
  );
}

/**
 * A column of a failed table, or a key in one of its cells, that a mask could name. The cells of a table are written into
 * its failure's words alone, so they cannot be taken out one by one.
 */
function maskedColumn(error: EnsureError, masking: Masking): string | undefined {
  if (!error.matcher.includes("Table")) return undefined;
  const rows = error.message.split("\n").filter((line) => /^\s*(?:[+-]\s+)?\|/.test(line));
  const headings = (rows[0] ?? "").split("|").map((column) => column.trim());
  const keys = [...rows.join("\n").matchAll(/([\w$-]+)\\?"?\s*:/g)].map((found) => found[1] as string);
  return [...headings, ...keys].find((name) => name !== "" && mayHide(name, masking));
}

/** What a check compared, found in the exchange or judged by itself, with what it hides added to `values`. */
function finder(exchanged: Exchanged, values: Hidden[], masking: Masking): (compared: unknown) => Found | undefined {
  return (compared) => {
    let found = find(exchanged.readable, compared);
    if (found !== undefined) return found;
    const read = exchanged.read?.(compared);
    if (read !== undefined) {
      values.push(...hiddenIn(exchanged));
      found = find(exchanged.readable, compared);
    }
    found ??= unseen(compared, masking);
    if (found !== undefined) hiddenValues(found.actual, found.shown, "$", values);
    return found;
  };
}

/**
 * The words of a failed custom check. Its own code made the comparison, so what it compared is looked for in the
 * exchange: what a mask hides is not quoted, whether it was received or only expected, and every other hidden value is
 * taken out of whatever the check wrote. A failure that holds others is written from the inside out.
 */
export function maskedCheckFailure(error: unknown, exchange: () => Exchanged, masking: Masking): string {
  const words = orAsItWas(error, () => hiddenIn(exchange()), () => {
    const exchanged = exchange();
    const values = [...hiddenIn(exchanged)];
    const seen = finder(exchanged, values, masking);
    return failureWords(error, {
      matcher: (failure) => checkedAgain(failure, seen, values, masking),
      words: (text) => scrub(text, values),
      names: (text) => maskedNames(text, masking).length > 0,
      value: (value) => {
        const found = seen(value);
        const hidden = found !== undefined && !isDeepStrictEqual(found.shown, found.actual);
        // As the polling assertion writes its last value.
        const written = inspect(found?.shown ?? value, { depth: 4, maxArrayLength: 10, breakLength: 60, sorted: true });
        return { written: scrub(written, values), hidden };
      },
    });
  });
  return netted(words, error, masking);
}

/** One failed matcher of a custom check, with what the masks and `values` name hidden. */
function checkedAgain(
  error: EnsureError,
  seen: (compared: unknown) => Found | undefined,
  values: readonly Hidden[],
  masking: Masking
): string {
  const column = maskedColumn(error, masking);
  if (column !== undefined) {
    const verdict = error.message.split("\n\n", 2).join("\n\n");
    return `${verdict}\n\nthe rows are not shown: a mask may hide "${column}" in them`;
  }
  const builtIn = error.message.startsWith(BUILT_IN_CALL);
  // A node's matcher writes what it likes, so anything it names counts.
  const named = builtIn ? [] : maskedNames(error.message, masking);
  const headline = headerOf(error.message);
  // What `toSatisfyAll` was to satisfy is written into its verdict.
  const quotesExpected = builtIn && error.matcher.startsWith("toSatisfy") && maskedNames(headline.slice(headline.indexOf("\n") + 1), masking).length > 0;
  const opening = quotesExpected ? `${firstLine(headline)}\nThe check did not pass` : openingOf(error, named);
  // A negated matcher says its subject was expected "not to" do what it names, or has `.not` in its call.
  const negated = /\bnot to\b/.test(opening) || /^[^\n]*\)\.not\./.test(error.message);
  // That the masked field is what differed is only known where the field itself was compared.
  const withheld = (paths: readonly string[], itself: boolean): string => {
    const where = paths.length > 0 ? `: ${[...new Set(paths)].join(", ")}` : "";
    const [call, ...verdict] = opening.split("\n");
    // A verdict on a number or a date quotes the bound the masked value was held to.
    const said = itself && /\d/.test(verdict.join("\n")) ? `${call}\nThe check did not pass` : opening;
    return `${said}\n\n${itself && !negated && where !== "" ? "a masked field differs" : "a masked field was compared"}${where}`;
  };

  const compared = error.actual;
  if (typeof compared === "string" || typeof compared === "number") {
    const matching = values.filter((entry) => Object.is(entry.value, compared));
    if (matching.length > 0) return withheld(matching.map((entry) => entry.path), true);
  }

  const found = seen(compared);
  // A list made of values taken out of the response (`pluck`, `map`): what was expected of them has no place to be masked by.
  const taken = found === undefined && typeof compared === "object" ? takenFrom(compared, values) : [];
  if (taken.length > 0) return withheld(taken, false);
  // What is not found in the exchange may be a copy of a part of it, so its keys are read as a body's and as headers'.
  const places = found === undefined ? [masking.fieldRoot(), headerCursor(masking)].map((cursor) => ({ cursor, path: "$" })) : [found.at];
  // Where a matcher keeps what it expected only in its words, those words are judged.
  const onlyInWords = error.expected === undefined && maskedNames(error.message.slice(headline.length), masking).length > 0;
  const expectedHidden =
    named.length > 0 ||
    quotesExpected ||
    onlyInWords ||
    places.some((place) => {
      // What `toHaveProperty` expects stands where its path leads, not at its subject.
      const read = readAt(error, place);
      return (read.path !== place.path && read.cursor.decision === "masked") || expectsHidden(error.expected, read, masking);
    });
  const receivedHidden = found !== undefined && !isDeepStrictEqual(found.shown, found.actual);
  if (!expectedHidden && !receivedHidden) {
    return scrub(messageOf(error), values);
  }

  const underMask = found !== undefined && found.at.path !== "$" && found.at.cursor.decision === "masked";
  if (found !== undefined && !underMask && !negated && COMPARATORS.has(error.matcher) && error.expected !== undefined) {
    const { actual, shown, at } = found;
    const comparison = { matcher: error.matcher as Comparator, actual, shown, at, expected: error.expected };
    return scrub(maskedComparison(error, () => comparison, masking), values);
  }
  return withheld(found === undefined ? [] : hiddenValues(found.actual, found.shown, found.at.path).map((entry) => entry.path), underMask);
}
