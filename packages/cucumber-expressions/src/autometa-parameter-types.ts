import type {
  ParameterTypeDefinition,
  ParameterTypeDefinitions,
} from "./parameter-types";

/**
 * Opt-in parameter types carried over from the v0 `@autometa/cucumber-expressions` package:
 * `boolean`, `bool`, `date`, `ordinal` and `text`.
 *
 * The v0 `primitive`, `any` and `unknown` types are intentionally not provided: they matched too
 * broadly and guessed at values. Use `{int}`, `{float}`, `{string}`, `{word}`, `{date}`,
 * `{boolean}` or define a narrow parameter type of your own.
 *
 * Nothing here is registered by default. Pass the preset to the runner builder:
 *
 * ```ts
 * import { autometaParameterTypes } from "@autometa/cucumber-expressions";
 *
 * const runner = CucumberRunner.builder().parameterTypes(autometaParameterTypes);
 * ```
 *
 * All patterns use non-capturing groups only, so each parameter yields exactly one raw value
 * (the matched text) and the transforms below can interpret it directly.
 */

// The preset is world agnostic: no transform reads the world.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyWorld = any;

const ISO_DATE_TIME =
  /(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))/;

const SHORT_DATE =
  /(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d(?:[+-][0-2]\d:[0-5]\d|Z))|(?:\d{4}-[01]\d-[0-3]\d)/;

const QUOTED_TEXT = /"(?:[^"\\]*(?:\\.[^"\\]*)*)"|'(?:[^'\\]*(?:\\.[^'\\]*)*)'/;

const QUOTED_EXACT = /^(?:"(.*)"|'(.*)')$/s;

function toText(value: unknown): string {
  const first = Array.isArray(value) ? (value[0] as unknown) : value;
  return first === undefined || first === null ? "" : String(first);
}

function stripQuotes(text: string): string {
  const match = QUOTED_EXACT.exec(text);
  return match ? (match[1] ?? match[2] ?? "") : text;
}

/** `{boolean}`: matches `true` or `false` and yields a boolean. */
export const booleanParameterType: ParameterTypeDefinition<AnyWorld, boolean> = {
  name: "boolean",
  pattern: /true|false/,
  transform: (value) => toText(value) === "true",
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/** `{bool}`: alias of `{boolean}`. */
export const boolParameterType: ParameterTypeDefinition<AnyWorld, boolean> = {
  name: "bool",
  pattern: /true|false/,
  transform: (value) => toText(value) === "true",
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/** `{date}`: matches an ISO date-time or `YYYY-MM-DD` and yields a `Date`. */
export const dateParameterType: ParameterTypeDefinition<AnyWorld, Date> = {
  name: "date",
  pattern: [ISO_DATE_TIME, SHORT_DATE],
  transform: (value) => new Date(toText(value)),
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/** `{ordinal}`: matches `1st`, `2nd`, `3rd`, `4th`... and yields the number. */
export const ordinalParameterType: ParameterTypeDefinition<AnyWorld, number> = {
  name: "ordinal",
  pattern: /\d+(?:st|nd|rd|th)/,
  transform: (value) => Number.parseInt(toText(value), 10),
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/** `{text}`: matches a single or double quoted string and yields it without the quotes. */
export const textParameterType: ParameterTypeDefinition<AnyWorld, string> = {
  name: "text",
  pattern: QUOTED_TEXT,
  transform: (value) => stripQuotes(toText(value)),
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/**
 * The v0 parameter type preset (`boolean`, `bool`, `date`, `ordinal`, `text`).
 * Opt-in: pass it to `CucumberRunner.builder().parameterTypes(...)`.
 */
export const autometaParameterTypes: ParameterTypeDefinitions<AnyWorld> = [
  booleanParameterType,
  boolParameterType,
  dateParameterType,
  ordinalParameterType,
  textParameterType,
];
