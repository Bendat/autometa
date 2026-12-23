/*
 * How a table's column heading finds its field of a row. The table matchers read through these, and so does anything that
 * has to know which field a heading stands for, such as `@autometa/http` when it decides whether a column is masked.
 */

/** Mirrors the table-header normaliser in `@autometa/gherkin`: `Reports To` becomes `reportsTo`. */
export function camelCase(header: string): string | undefined {
  const words = header
    .replace(/[^0-9A-Za-z]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  const [first, ...rest] = words;
  if (first === undefined) {
    return undefined;
  }
  return [
    first.toLowerCase(),
    ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()),
  ].join("");
}

/**
 * The paths a column heading can read, in the order they are tried: the heading as written, as a dotted path, and in camel
 * case. The first that a row has is the column's field.
 */
export function columnPaths(header: string): readonly (readonly string[])[] {
  const camel = camelCase(header);
  return [[header], ...(header.includes(".") ? [header.split(".")] : []), ...(camel === undefined ? [] : [[camel]])];
}
