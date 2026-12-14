import { defineParameterType } from "@autometa/autometa";

/*
 * The parameter types this suite's steps use, written as suite-tree definitions. They are pasted here rather than
 * imported from a package: the v0 `{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}`, and one narrow type of
 * this example's own, `{jsonLiteral}`.
 *
 * `src/suite.ts` registers all of them on the root, so every step in the tree can use them. Paste only the ones a
 * project needs. A name is unique across the tree.
 */

/** `{jsonLiteral}` yields one of these: a JSON literal, decided by `JSON.parse`. */
export type JsonLiteral = null | boolean | number | string;

// Dates: an ISO date-time with `Z` or an offset (seconds and fractions optional), or a plain `YYYY-MM-DD`.
const ISO_DATE_TIME =
  /(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))/;

const SHORT_DATE =
  /(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\d)/;

// Single or double quotes, with a backslash-escaped quote of the same kind allowed inside.
const QUOTED_TEXT = /"(?:[^"\\]*(?:\\.[^"\\]*)*)"|'(?:[^'\\]*(?:\\.[^'\\]*)*)'/;

const QUOTED_EXACT = /^(?:"(.*)"|'(.*)')$/s;

function stripQuotes(text: string): string {
  const match = QUOTED_EXACT.exec(text);
  return match ? match[1] ?? match[2] ?? "" : text;
}

/** `{boolean}`: matches `true` or `false` and yields a boolean. */
export const booleanParameterType = defineParameterType({
  name: "boolean",
  regexp: /true|false/,
  transformer: (text: string): boolean => text === "true",
});

/** `{bool}`: the same type under its short v0 name. */
export const boolParameterType = defineParameterType({
  name: "bool",
  regexp: /true|false/,
  transformer: (text: string): boolean => text === "true",
});

/** `{date}`: matches an ISO date-time or `YYYY-MM-DD` and yields a `Date`. */
export const dateParameterType = defineParameterType({
  name: "date",
  regexp: [ISO_DATE_TIME, SHORT_DATE],
  transformer: (text: string): Date => new Date(text),
});

/** `{ordinal}`: matches `1st`, `2nd`, `3rd`, `4th`... and yields the number. */
export const ordinalParameterType = defineParameterType({
  name: "ordinal",
  regexp: /\d+(?:st|nd|rd|th)/,
  transformer: (text: string): number => Number.parseInt(text, 10),
});

/** `{text}`: matches a single or double quoted string and yields it without the quotes. */
export const textParameterType = defineParameterType({
  name: "text",
  regexp: QUOTED_TEXT,
  transformer: (text: string): string => stripQuotes(text),
});

/**
 * `{jsonLiteral}`: a strict type for steps that really accept mixed values. Only JSON literals match (`null`, `true`,
 * `false`, a JSON number or a double-quoted JSON string), and `JSON.parse` decides the value, so nothing is guessed:
 * `active`, `missing`, `1,000` or `1,5` simply do not match.
 */
export const jsonLiteralParameterType = defineParameterType({
  name: "jsonLiteral",
  regexp:
    /null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*"/,
  transformer: (text: string): JsonLiteral => JSON.parse(text) as JsonLiteral,
});

/** The types the root registers, in one list. */
export const parameterTypes = [
  booleanParameterType,
  boolParameterType,
  dateParameterType,
  ordinalParameterType,
  textParameterType,
  jsonLiteralParameterType,
] as const;
