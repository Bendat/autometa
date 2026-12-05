import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";

import { compileModules } from "./module-compiler";

type Loaders = Record<string, () => Promise<Record<string, unknown>>>;

describe("compileModules with lazy: true", () => {
  let dir: string;
  const ran = (): string[] => ((globalThis as { __lazyRan?: string[] }).__lazyRan ??= []);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-lazy-"));
    (globalThis as { __lazyRan?: string[] }).__lazyRan = [];
    mkdirSync(join(dir, "steps"), { recursive: true });
    writeFileSync(join(dir, "shared.ts"), `export const shared = { id: Math.random() };\n(globalThis as any).__lazyRan.push("shared");\n`);
    writeFileSync(join(dir, "steps", "a.ts"), `import { shared } from "../shared";\n(globalThis as any).__lazyRan.push("a");\nexport const a = shared;\n`);
    writeFileSync(join(dir, "steps", "b.ts"), `import { shared } from "../shared";\n(globalThis as any).__lazyRan.push("b");\nexport const b = shared;\nexport default { named: "b" };\n`);
    writeFileSync(join(dir, "steps", "broken.ts"), `throw new Error("broken step file");\n`);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete (globalThis as { __lazyRan?: string[] }).__lazyRan;
  });

  const compile = async (files: string[], format: "cjs" | "esm"): Promise<Loaders> => {
    const result = await compileModules(files, { cwd: dir, cacheDir: join(dir, ".cache"), lazy: true, builder: { format } });
    const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
    return (bundle.loaders ?? bundle.default) as Loaders;
  };

  for (const format of ["cjs", "esm"] as const) {
    describe(`as ${format}`, () => {
      it("runs no file until its loader is called, and runs each once, in the order asked for", async () => {
        const loaders = await compile([join(dir, "steps", "a.ts"), join(dir, "steps", "b.ts")], format);
        expect(Object.keys(loaders).map((key) => key.slice(dir.length))).toEqual(["/steps/a.ts", "/steps/b.ts"]);
        expect(ran()).toEqual([]);

        await (loaders[join(dir, "steps", "b.ts").replace(/\\/gu, "/")] as () => Promise<unknown>)();
        expect(ran()).toEqual(["shared", "b"]);
        await (loaders[join(dir, "steps", "b.ts").replace(/\\/gu, "/")] as () => Promise<unknown>)();
        expect(ran()).toEqual(["shared", "b"]);
      });

      it("returns each file's exports and shares the modules the files import", async () => {
        const loaders = await compile([join(dir, "steps", "a.ts"), join(dir, "steps", "b.ts")], format);
        const a = await (loaders[join(dir, "steps", "a.ts").replace(/\\/gu, "/")] as () => Promise<{ a: unknown }>)();
        const b = await (loaders[join(dir, "steps", "b.ts").replace(/\\/gu, "/")] as () => Promise<{ b: unknown; default: unknown }>)();
        expect(a.a).toBe(b.b);
        expect(b.default).toEqual({ named: "b" });
      });

      it("keeps a file that throws from stopping the others", async () => {
        const loaders = await compile([join(dir, "steps", "a.ts"), join(dir, "steps", "broken.ts")], format);
        await expect((loaders[join(dir, "steps", "broken.ts").replace(/\\/gu, "/")] as () => Promise<unknown>)()).rejects.toThrow("broken step file");
        await expect((loaders[join(dir, "steps", "a.ts").replace(/\\/gu, "/")] as () => Promise<unknown>)()).resolves.toBeDefined();
      });
    });
  }
});
