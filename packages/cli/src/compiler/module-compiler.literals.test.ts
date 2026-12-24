import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";

import { compileModules } from "./module-compiler";

// File names that would end a script element or a line if written into the generated source as they are.
// Windows refuses `<`, `>` and `"` in a name.
const names =
  process.platform === "win32"
    ? ["line\u2028and\u2029paragraph.ts"]
    : ["a</script><script>.ts", "line\u2028and\u2029paragraph.ts", `quote"'\`\${x}.ts`];

describe("paths written into the generated entry", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-literals-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const write = (name: string): string => {
    const file = join(dir, name);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, "export const loaded = true;\n");
    return file;
  };

  for (const lazy of [true, false]) {
    it(`cannot break out of their literals (${lazy ? "lazy" : "eager"})`, async () => {
      const files = names.map(write);
      const result = await compileModules(files, { cwd: dir, cacheDir: join(dir, ".cache"), lazy, builder: { format: "esm" } });

      const source = await readFile(join(result.outDir, "__entry__.ts"), "utf8");
      expect(source).not.toMatch(/[<\u2028\u2029]/u);

      const bundle = (await import(importUrl(result.bundlePath))) as {
        loaders?: Record<string, () => Promise<{ loaded: boolean }>>;
        modules?: { loaded: boolean }[];
      };
      if (lazy) {
        const loaders = bundle.loaders ?? {};
        expect(Object.keys(loaders)).toEqual(files.map((file) => file.replace(/\\/gu, "/")));
        for (const load of Object.values(loaders)) await expect(load()).resolves.toMatchObject({ loaded: true });
      } else {
        expect(bundle.modules?.map((module) => module.loaded)).toEqual(files.map(() => true));
      }
    });
  }
});
