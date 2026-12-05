/**
 * Replaces secrets in text before it is written. The mapper applies one redactor to every string
 * it writes: attachment bodies and names, error messages and stack traces, and the feature
 * source (so a secret typed into a feature file is masked everywhere the text appears).
 */
export type Redactor = (text: string) => string;

export const REDACTION_MASK = "***";

/**
 * A redactor that replaces every occurrence of each of `secrets` with {@link REDACTION_MASK}.
 * Empty and very short values (under 3 characters) are ignored: masking them would mangle
 * ordinary text. Longer secrets are replaced first, so one that contains another is masked whole.
 * Plain string search, no regular expressions.
 */
export function createLiteralRedactor(secrets: Iterable<string>): Redactor {
  const values = [...new Set(secrets)]
    .filter((value) => value.length >= 3)
    .sort((a, b) => b.length - a.length);
  if (values.length === 0) {
    return (text) => text;
  }
  return (text) => {
    let result = text;
    for (const value of values) {
      if (result.includes(value)) {
        result = result.split(value).join(REDACTION_MASK);
      }
    }
    return result;
  };
}
