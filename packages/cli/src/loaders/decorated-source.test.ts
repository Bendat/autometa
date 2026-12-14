import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
});
