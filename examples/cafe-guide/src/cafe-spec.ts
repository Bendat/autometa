import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createSpec, type OpenApiDocument } from "@autometa/autometa/openapi";

const SOURCE = "openapi.json";

/**
 * The project's folder: the one that holds the config, found the way the command finds it, from the working folder upwards.
 * It reads no environment variable, which a project file may not do while it loads. A path in the config resolves
 * against that folder wherever the run starts, and `__dirname` and `import.meta` are not the same on all four hosts,
 * so neither is used.
 */
const projectFolder = (): string => {
  for (let folder = process.cwd(); ; folder = dirname(folder)) {
    if (existsSync(join(folder, "autometa.config.ts"))) return folder;
    if (dirname(folder) === folder) return process.cwd();
  }
};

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
const document = JSON.parse(readFileSync(join(projectFolder(), SOURCE), "utf8")) as OpenApiDocument;

/**
 * The café's OpenAPI document, read from the file the config names (`openapi.specs.cafe.source`). A client that holds it
 * names the operation each call belongs to, and that is what `autometa coverage openapi` counts. The file is read with
 * `readFileSync` from the project's folder, so it loads the same on every host and from any folder, and its hash is the
 * one the coverage command computes for the same file.
 */
export const cafeSpec = createSpec({
  name: "cafe",
  source: SOURCE,
  hash: `sha256:${createHash("sha256").update(JSON.stringify(sorted(document))).digest("hex")}`,
  declaredVersion: "3.1.0",
  document,
});
// #endregion
