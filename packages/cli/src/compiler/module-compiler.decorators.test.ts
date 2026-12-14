import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importUrl } from "../loaders/import-url";

import { compileModules } from "./module-compiler";

type Loaders = Record<string, () => Promise<Record<string, unknown>>>;

/**
 * A class decorator and a field decorator that record how the compiler called them. A standard decorator is given a
 * context object; a legacy one is given the constructor (or prototype) and, for a field, its name.
 */
const DECORATORS = `
interface Info { kind?: string; name?: string }
export const calls: string[] = [];
export function labelled(label: string) {
  return function (_value: unknown, context?: unknown) {
    const standard = typeof context === "object" && context !== null;
    calls.push(standard ? "class:" + (context as Info).kind + ":" + String((context as Info).name) + ":" + label : "class(legacy)");
  };
}
export function audited(_target: unknown, context?: unknown) {
  const standard = typeof context === "object" && context !== null;
  calls.push(standard ? "field:" + (context as Info).kind + ":" + String((context as Info).name) : "field(legacy)");
}
`;

const STANDARD = `
import { audited, labelled, calls } from "./decorators";
export { calls };
@labelled("till")
export class Till {
  @audited accessor total = 0;
}
`;

const LEGACY = `
import { audited, labelled, calls } from "./decorators";
export { calls };
@labelled("till")
export class Till {
  @audited total = 0;
}
`;

describe("compileModules and decorators", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-decorators-"));
    mkdirSync(join(dir, "steps"), { recursive: true });
    writeFileSync(join(dir, "steps", "decorators.ts"), DECORATORS);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Compiles `steps/till.ts`, loads it, and returns what the decorators recorded and what an instance holds. */
  const run = async (format: "cjs" | "esm", target?: string): Promise<{ calls: string[]; total: unknown }> => {
    const entry = join(dir, "steps", "till.ts");
    const result = await compileModules([entry], {
      cwd: dir,
      cacheDir: join(dir, ".cache"),
      lazy: true,
      builder: { format, ...(target ? { target } : {}) },
    });
    const bundle = (await import(importUrl(result.bundlePath))) as { loaders?: Loaders; default?: Loaders };
    const loaders = (bundle.loaders ?? bundle.default) as Loaders;
    const exported = (await (loaders[entry.replace(/\\/gu, "/")] as () => Promise<Record<string, unknown>>)()) as {
      calls: string[];
      Till: new () => { total: unknown };
    };
    return { calls: [...exported.calls], total: new exported.Till().total };
  };

  for (const format of ["cjs", "esm"] as const) {
    describe(`as ${format}`, () => {
      it("compiles a standard class decorator and an accessor field decorator at the default target", async () => {
        writeFileSync(join(dir, "steps", "till.ts"), STANDARD);
        expect(await run(format)).toEqual({ calls: ["field:accessor:total", "class:class:Till:till"], total: 0 });
      });

      it.each(["node18", "node20", "node22", "es2022"])("compiles them for the target %s", async (target) => {
        writeFileSync(join(dir, "steps", "till.ts"), STANDARD);
        expect((await run(format, target)).calls).toEqual(["field:accessor:total", "class:class:Till:till"]);
      });

      it("gives legacy decorators when the project's tsconfig sets experimentalDecorators", async () => {
        writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { experimentalDecorators: true } }));
        writeFileSync(join(dir, "steps", "till.ts"), LEGACY);
        expect((await run(format)).calls).toEqual(["field(legacy)", "class(legacy)"]);
      });
    });
  }
});
