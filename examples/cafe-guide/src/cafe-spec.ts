import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fromProject } from "@autometa/autometa";
import { createSpec, type OpenApiDocument } from "@autometa/autometa/openapi";

const SOURCE = "openapi.json";

/** The document with its keys in order at every depth, the form `autometa coverage openapi` hashes. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted((value as Record<string, unknown>)[key])])
        )
      : value;

// #region cafe-spec
const document = JSON.parse(readFileSync(fromProject(SOURCE), "utf8")) as OpenApiDocument;

/**
 * The café's OpenAPI document, read from the file the config names (`openapi.specs.cafe.source`). A client that holds it
 * names the operation each call belongs to, and that is what `autometa coverage openapi` counts. The file is read with
 * `readFileSync` from the project's folder (`fromProject`), so it loads the same on every host and from any folder, and
 * its hash is the one the coverage command computes for the same file.
 */
export const cafeSpec = createSpec({
  name: "cafe",
  source: SOURCE,
  hash: `sha256:${createHash("sha256").update(JSON.stringify(sorted(document))).digest("hex")}`,
  declaredVersion: "3.1.0",
  document,
});
// #endregion
