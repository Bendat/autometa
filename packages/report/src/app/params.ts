/**
 * Highlight spans for a step's parameters: the text matched against the step definition's
 * expression, as `[start, end)` pairs. With no expression, or one that does not match, quoted
 * strings and numbers are taken as parameters.
 */
type Span = [number, number];

const fallbackSpans = (text: string): Span[] =>
  [...text.matchAll(/"[^"]*"|'[^']*'|(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g)].map(
    (match) => [match.index ?? 0, (match.index ?? 0) + match[0].length]
  );

const cucumberPattern = (expression: string): string =>
  expression
    .replace(/[.*+?^$()|[\]\\]/g, "\\$&")
    .replace(/\{string\}/g, `("[^"]*"|'[^']*')`)
    .replace(/\{(int|float)\}/g, "(-?\\d*\\.?\\d+)")
    .replace(/\{word\}/g, "(\\S+)")
    .replace(/\{[A-Za-z_]*\}/g, "(.+?)");

export function paramSpans(
  text: string,
  expression?: string,
  type?: string
): Span[] {
  if (!expression) {
    return fallbackSpans(text);
  }
  const pattern =
    type === "REGULAR_EXPRESSION"
      ? expression
      : `^${cucumberPattern(expression)}$`;
  try {
    const match = new RegExp(pattern, "d").exec(text) as
      | (RegExpExecArray & { indices?: Span[] })
      | null;
    if (!match?.indices) {
      return fallbackSpans(text);
    }
    return match.indices
      .slice(1)
      .filter((range): range is Span => range !== undefined);
  } catch {
    return fallbackSpans(text);
  }
}
