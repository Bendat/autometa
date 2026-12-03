import type { ParameterTypeDefinition } from "@autometa/cucumber-expressions";

/*
 * Project-specific parameter types that sit next to the preset.
 *
 * They are deliberately narrow: each one matches a small, explicit pattern and
 * returns a well-typed value, which is what the v0 `{primitive}` type did not do.
 */

// Parameter types here do not read the world, so they work with any world type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyWorld = any;

/** Patterns without capture groups yield the matched text; normalise defensively. */
function rawText(value: unknown): string {
  const first = Array.isArray(value) ? (value[0] as unknown) : value;
  return String(first ?? "");
}

export type JsonLiteral = null | boolean | number | string;

/**
 * `{jsonLiteral}`: a strict replacement for v0 `{primitive}` when a step really
 * accepts mixed values. Only JSON literals match (`null`, `true`, `false`, a JSON
 * number or a double-quoted JSON string), and `JSON.parse` decides the value, so
 * nothing is guessed: `active`, `missing`, `1,000` or `1,5` simply do not match.
 */
export const jsonLiteralParameterType: ParameterTypeDefinition<
  AnyWorld,
  JsonLiteral
> = {
  name: "jsonLiteral",
  pattern:
    /null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*"/,
  transform: (value) => JSON.parse(rawText(value)) as JsonLiteral,
  useForSnippets: false,
};

export type Priority = "LOW" | "MEDIUM" | "HIGH";

/** `{priority}`: a small enum type, used to show cherry-picking next to your own types. */
export const priorityParameterType: ParameterTypeDefinition<
  AnyWorld,
  Priority
> = {
  name: "priority",
  pattern: /low|medium|high/,
  transform: (value) => rawText(value).toUpperCase() as Priority,
};

/**
 * A project-specific `{date}` (day/month/year, read as midnight UTC). It has the same
 * name as the preset's `{date}`, so it can only be registered instead of it, never
 * alongside it.
 */
export const dayMonthYearDateParameterType: ParameterTypeDefinition<
  AnyWorld,
  Date
> = {
  name: "date",
  pattern: /[0-3]\d\/[01]\d\/\d{4}/,
  transform: (value) => {
    const [day, month, year] = rawText(value).split("/").map(Number);
    return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  },
};
