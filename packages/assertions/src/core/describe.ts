// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as matcherUtilsNs from "jest-matcher-utils";

const { printExpected, printReceived } = "printExpected" in matcherUtilsNs ? matcherUtilsNs : (matcherUtilsNs as unknown as { default: typeof matcherUtilsNs }).default;

/** A value as a failure message prints it, on one line, for the received side. */
export function showReceived(value: unknown): string {
  return printReceived(value);
}

/** A value as a failure message prints it, on one line, for the expected side. */
export function showExpected(value: unknown): string {
  return printExpected(value);
}

/** Indents every line of `text` by `spaces`. */
export function indent(text: string, spaces = 4): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line.length > 0 ? `${pad}${line}` : line))
    .join("\n");
}

/** The most entries a failure message lists before it says how many more there are. */
export const LIST_LIMIT = 10;

/** `items` cut to `limit`, and the line that says what was cut (empty when nothing was). */
export function capped<T>(
  items: readonly T[],
  limit = LIST_LIMIT
): { readonly shown: readonly T[]; readonly more: string } {
  if (items.length <= limit) {
    return { shown: items, more: "" };
  }
  const hidden = items.length - limit;
  return { shown: items.slice(0, limit), more: `... and ${hidden} more` };
}

const UNITS: readonly (readonly [string, number])[] = [
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1_000],
  ["ms", 1],
];

/** A span of milliseconds as people say it: `2m 13s`, `1h 5m`, `850ms`. */
export function formatDuration(milliseconds: number): string {
  let rest = Math.round(Math.abs(milliseconds));
  if (rest === 0) {
    return "0ms";
  }
  const parts: string[] = [];
  for (const [unit, size] of UNITS) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      parts.push(`${count}${unit}`);
      rest -= count * size;
    }
  }
  return parts.join(" ");
}

/** `1 item`, `3 items`. */
export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
