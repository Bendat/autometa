import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const sources = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return path.endsWith(".ts") ? [path] : [];
  });

describe("the package source", () => {
  // Jest runs a test file in a vm context where `import()` throws ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG,
  // so loading a spec must not depend on one. ES-module-only libraries are bundled instead (see tsup.config.ts).
  it("has no dynamic import(), which fails under Jest", () => {
    const offenders = sources(join(__dirname, "..")).filter((path) => /(^|[^\w.])import\s*\(/.test(readFileSync(path, "utf8").replace(/\/\/.*$/gm, "")));
    expect(offenders).toEqual([]);
  });
});
