import type {
  ParameterTypeDefinition,
  ParameterTypeDefinitions,
} from "./parameter-types";

/**
 * Opt-in parameter types carried over from the v0 `@autometa/cucumber-expressions` package:
 * `boolean`, `bool`, `primitive`, `date`, `ordinal`, `text`, `any` and `unknown`.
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

/** Comma-thousands numbers such as "1", "1,000" and "1,000.00", or plain decimals. */
const NUMBER_COMMA_DELIMITED = /-?(?:\d*\.?\d+|\d{1,3}(?:,\d{3})*(?:\.\d+)?)/;

/** Period-thousands numbers with a decimal comma such as "1", "1.000,00" and "1,5". */
const NUMBER_PERIOD_DELIMITED = /-?(?:\d*,?\d+|\d{1,3}(?:\.\d{3})*(?:,\d+))/;

const QUOTED_TEXT = /"(?:[^"\\]*(?:\\.[^"\\]*)*)"|'(?:[^'\\]*(?:\\.[^'\\]*)*)'/;

function anchored(pattern: RegExp): RegExp {
  return new RegExp(`^(?:${pattern.source})$`);
}

const ISO_DATE_TIME_EXACT = anchored(ISO_DATE_TIME);
const SHORT_DATE_EXACT = anchored(SHORT_DATE);
const PLAIN_NUMBER_EXACT = /^-?(?:\d*\.)?\d+$/;
const COMMA_THOUSANDS_EXACT = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const PERIOD_THOUSANDS_EXACT = /^-?\d{1,3}(?:\.\d{3})*,\d+$/;
const QUOTED_EXACT = /^(?:"(.*)"|'(.*)')$/s;

function toText(value: unknown): string {
  const first = Array.isArray(value) ? (value[0] as unknown) : value;
  return first === undefined || first === null ? "" : String(first);
}

function stripQuotes(text: string): string {
  const match = QUOTED_EXACT.exec(text);
  return match ? (match[1] ?? match[2] ?? "") : text;
}

function parsePrimitive(text: string): unknown {
  switch (text) {
    case "null":
      return null;
    case "undefined":
    case "missing":
      return undefined;
    case "true":
    case "enabled":
    case "active":
      return true;
    case "false":
    case "disabled":
    case "inactive":
      return false;
    case "NaN":
      return Number.NaN;
    case "Infinity":
      return Number.POSITIVE_INFINITY;
    case "-Infinity":
      return Number.NEGATIVE_INFINITY;
    default:
      break;
  }

  // Quoted values are always strings, so "123" and "2020-01-01" stay text.
  if (QUOTED_EXACT.test(text)) {
    return stripQuotes(text);
  }

  if (ISO_DATE_TIME_EXACT.test(text)) {
    return new Date(text);
  }

  if (SHORT_DATE_EXACT.test(text)) {
    return new Date(Date.parse(text));
  }

  if (PLAIN_NUMBER_EXACT.test(text)) {
    return Number.parseFloat(text);
  }

  if (COMMA_THOUSANDS_EXACT.test(text)) {
    return Number.parseFloat(text.replace(/,/g, ""));
  }

  if (PERIOD_THOUSANDS_EXACT.test(text)) {
    return Number.parseFloat(text.replace(/\./g, "").replace(",", "."));
  }

  // The `empty` keyword is matched by the pattern but, as in v0, has no special value.
  return text;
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

/**
 * `{primitive}`: infers a JavaScript value from the matched text.
 *
 * - `null`, `undefined`/`missing`, `NaN`, `Infinity`, `-Infinity`
 * - `true`/`false`, `enabled`/`disabled` and `active`/`inactive` become booleans
 * - ISO date-times and `YYYY-MM-DD` become `Date`
 * - numbers (`12`, `-1.5`, `1,000.50`, `1.000,50`) become numbers
 * - quoted values (`"text"` or `'text'`) become strings with the quotes removed, so `"123"`
 *   stays a string
 */
export const primitiveParameterType: ParameterTypeDefinition<AnyWorld> = {
  name: "primitive",
  pattern: [
    /true|false/,
    /enabled|disabled/,
    /active|inactive/,
    /null/,
    /empty/,
    /undefined|missing/,
    /NaN/,
    /Infinity/,
    /-Infinity/,
    ISO_DATE_TIME,
    SHORT_DATE,
    NUMBER_COMMA_DELIMITED,
    NUMBER_PERIOD_DELIMITED,
    /"[^"]*"/,
    /'[^']*'/,
  ],
  transform: (value) => parsePrimitive(toText(value)),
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

/** `{any}`: matches anything (`.*`) and yields the raw text. */
export const anyParameterType: ParameterTypeDefinition<AnyWorld, string> = {
  name: "any",
  pattern: /.*/,
  transform: (value) => toText(value),
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/** `{unknown}`: alias of `{any}`. */
export const unknownParameterType: ParameterTypeDefinition<AnyWorld, string> = {
  name: "unknown",
  pattern: /.*/,
  transform: (value) => toText(value),
  useForSnippets: false,
  preferForRegexpMatch: false,
  builtin: false,
};

/**
 * The v0 parameter type preset (`boolean`, `bool`, `primitive`, `date`, `ordinal`, `text`,
 * `any`, `unknown`). Opt-in: pass it to `CucumberRunner.builder().parameterTypes(...)`.
 */
export const autometaParameterTypes: ParameterTypeDefinitions<AnyWorld> = [
  booleanParameterType,
  boolParameterType,
  primitiveParameterType,
  dateParameterType,
  ordinalParameterType,
  textParameterType,
  anyParameterType,
  unknownParameterType,
];
