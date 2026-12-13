/**
 * Whether a media type names text a person can read, as opposed to bytes: `text/*`, JSON, XML and
 * the structured-suffix types (`application/problem+json`, `image/svg+xml`), and a few
 * line-oriented formats. Parameters (`; charset=utf-8`) are ignored.
 */
const TEXT_APPLICATION = new Set([
  "application/json",
  "application/xml",
  "application/x-ndjson",
  "application/ndjson",
  "application/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "application/yaml",
  "application/x-yaml",
  "application/x-www-form-urlencoded",
  "application/graphql",
  "application/sql",
  "application/xhtml+xml",
]);

export const isTextMediaType = (mediaType: string): boolean => {
  const type = (mediaType.split(";")[0] ?? "").trim().toLowerCase();
  return (
    type.startsWith("text/") ||
    TEXT_APPLICATION.has(type) ||
    type.endsWith("+json") ||
    type.endsWith("+xml") ||
    type.endsWith("+yaml")
  );
};
