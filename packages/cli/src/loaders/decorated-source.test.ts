import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadProject } from "@autometa/project";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { lowerDecoratedSource } from "./decorated-source";

const STANDARD = `
function mark(_value: unknown, context: ClassDecoratorContext) {
  (globalThis as { __lowered?: string[] }).__lowered = [context.kind, String(context.name)];
}
@mark
export class Till {
  accessor total = 0;
}
`;

describe("lowerDecoratedSource", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "autometa-lowered-"));
    mkdirSync(join(dir, "steps"), { recursive: true });
    delete (globalThis as { __lowered?: string[] }).__lowered;
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("leaves a file without decorators or accessor fields to the loader", () => {
    const file = join(dir, "steps", "plain.ts");
    expect(lowerDecoratedSource(file, "/** @param name A name. */\nexport const greet = (name: string): string => name;\n")).toBeUndefined();
  });

  it.each([
    ["a decorator after export", "function mark(_v: unknown, _c: unknown) {}\nexport @mark class Till {}\n"],
    ["a decorator after export default", "function mark(_v: unknown, _c: unknown) {}\nexport default @mark class {}\n"],
    ["a decorator before export", "function mark(_v: unknown, _c: unknown) {}\n@mark export class Till {}\n"],
    ["a decorator with arguments", "function mark(_a: string) { return (_v: unknown, _c: unknown) => {}; }\n@mark(\"x\") export class Till {}\n"],
    ["a class on one line", "function mark(_v: unknown, _c: unknown) {}\nclass Till { @mark accessor total = 0 }\n"],
    ["an accessor field on one line", "class Till { accessor total = 0 }\n"],
    ["a static accessor field", "export class Till {\n  static accessor total = 0;\n}\n"],
    ["a decorator after code on the same line", "function mark(_v: unknown, _c: unknown) {} class Till { x = 1; @mark y = 2 }\n"],
  ])("lowers %s", (_name, source) => {
    const file = join(dir, "steps", "inline.ts");
    writeFileSync(file, source);
    const lowered = lowerDecoratedSource(file, source);
    expect(lowered).toBeDefined();
    expect(lowered).not.toMatch(/@mark|accessor total/u);
  });

  it.each([
    ["a doc comment", "/**\n * @param name A name.\n */\nexport const greet = (name: string): string => name;\n"],
    ["a line comment", "// @ts-expect-error not a decorator\nexport const n: number = 1;\n"],
    ["a package name in an import", "import { defineSuite } from \"@autometa/autometa\";\nexport const root = defineSuite({});\n"],
    ["an address in a string", "export const mail = \"maya@example.com\";\n"],
    ["the word in a name", "export const accessorCount: number = 1;\n"],
  ])("leaves %s to the loader", (_name, source) => {
    expect(lowerDecoratedSource(join(dir, "steps", "plain.ts"), source)).toBeUndefined();
  });

  it("leaves a file that is not TypeScript to the loader", () => {
    expect(lowerDecoratedSource(join(dir, "steps", "a.js"), "@mark\nclass A {}\n")).toBeUndefined();
  });

  it("lowers standard decorators and accessor fields to plain modules", () => {
    const file = join(dir, "steps", "till.ts");
    writeFileSync(file, STANDARD);
    const lowered = lowerDecoratedSource(file, STANDARD);
    expect(lowered).toBeDefined();
    expect(lowered).not.toMatch(/@mark/u);
    expect(lowered).not.toMatch(/accessor total/u);
    expect(lowered).toMatch(/export \{/u);
  });

  it("lowers legacy decorators when the project's tsconfig sets experimentalDecorators", () => {
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { experimentalDecorators: true } }));
    const legacy = "function mark(_target: unknown) {}\n@mark\nexport class Till {}\n";
    const file = join(dir, "steps", "till.ts");
    writeFileSync(file, legacy);
    expect(lowerDecoratedSource(file, legacy)).toMatch(/__decorateClass/u);
  });

  it("is what the project loader runs a decorated step file through", async () => {
    writeFileSync(
      join(dir, "autometa.config.ts"),
      `import { defineConfig } from "@autometa/config";\nexport default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });\n`
    );
    mkdirSync(join(dir, "features"), { recursive: true });
    writeFileSync(join(dir, "features", "f.feature"), "Feature: F\n");
    writeFileSync(join(dir, "steps", "till.ts"), STANDARD);
    await loadProject({ cwd: dir, env: {}, definitions: true, transformSource: lowerDecoratedSource });
    expect((globalThis as { __lowered?: string[] }).__lowered).toEqual(["class", "Till"]);
  });

  describe("the line a finding names", () => {
    const CONFIG = `import { defineConfig } from "@autometa/config";\nexport default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });\n`;

    /** A decorated class, then a step file that starts a process while it loads: the preflight's AM1103, on the line written. */
    const withSpawn = (decorated: string): string => `import { spawn } from "node:child_process";\n\n${decorated}\n\n// Two lines of comment\n// below the class.\nspawn("echo", ["till"]);\n`;

    it.each([
      ["standard decorators", "function mark(_v: unknown, _c: unknown) {}\n@mark\nexport class Till {\n  accessor total = 0;\n}", undefined],
      [
        "legacy decorators",
        "function mark(_t: unknown) {}\n@mark\nexport class Till {\n  total = 0;\n}",
        { compilerOptions: { experimentalDecorators: true } },
      ],
    ])("is the line the file has, under %s", async (_name, decorated, tsconfig) => {
      writeFileSync(join(dir, "autometa.config.ts"), CONFIG);
      mkdirSync(join(dir, "features"), { recursive: true });
      writeFileSync(join(dir, "features", "f.feature"), "Feature: F\n");
      if (tsconfig) {
        writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(tsconfig));
      }
      const source = withSpawn(decorated);
      writeFileSync(join(dir, "steps", "till.ts"), source);
      // A stack names the real path of a file; the project's root is compared with it.
      const loaded = await loadProject({
        cwd: realpathSync(dir),
        env: {},
        definitions: true,
        mode: "introspect",
        detectors: "warn",
        transformSource: lowerDecoratedSource,
      });
      const written = source.split("\n").findIndex((line) => line.startsWith("spawn(")) + 1;
      const finding = loaded.input.diagnostics?.find((diagnostic) => diagnostic.code === "AM1103");
      expect(finding?.line).toBe(written);
    });
  });
});
