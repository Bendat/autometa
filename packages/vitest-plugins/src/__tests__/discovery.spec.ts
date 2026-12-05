import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { autometa } from "../index";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "discovery");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";

async function transformFrom(viteRoot: string, featurePath?: string): Promise<string> {
  const plugin = autometa({ legacy: true }) as unknown as {
    configResolved(config: { root: string }): Promise<void>;
    transform(code: string, id: string): { code?: string } | string | undefined;
  };
  await plugin.configResolved({ root: viteRoot });
  const out = plugin.transform(FEATURE, featurePath ?? join(viteRoot, "deep.feature"));
  return typeof out === "string" ? out : (out?.code ?? "");
}

describe("vitest plugin config discovery (legacy transform)", () => {
  const saved = process.env.AUTOMETA_CONFIG;

  beforeEach(() => {
    delete process.env.AUTOMETA_CONFIG;
  });

  afterEach(() => {
    if (saved === undefined) {
      delete process.env.AUTOMETA_CONFIG;
    } else {
      process.env.AUTOMETA_CONFIG = saved;
    }
  });

  it("finds the config in a parent folder of the Vite root", async () => {
    const code = await transformFrom(join(fixtures, "app", "deep"));
    expect(code).toContain("found-steps");
    expect(code).not.toContain("other-steps");
  });

  it("uses the config named by AUTOMETA_CONFIG instead of searching", async () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "other", "autometa.config.ts");
    const code = await transformFrom(join(fixtures, "app", "deep"));
    expect(code).toContain("other-steps");
    expect(code).not.toContain("found-steps");
  });

  it("fails with AM1001 when AUTOMETA_CONFIG names a missing file", async () => {
    process.env.AUTOMETA_CONFIG = join(fixtures, "missing.config.ts");
    await expect(transformFrom(join(fixtures, "app", "deep"))).rejects.toThrow(/AM1001/);
  });

  describe("config above the Vite root", () => {
    const project = join(fixtures, "above-root");
    const viteRoot = join(project, "tests");

    it("resolves group roots against the config folder, not the Vite root", async () => {
      const code = await transformFrom(viteRoot, join(viteRoot, "features", "root.feature"));
      const json = /const __AUTOMETA_GROUP_INDEX = (.*);/u.exec(code)?.[1] ?? "null";
      const index = JSON.parse(json) as { groups: { group: string; rootAbs: string }[] };
      expect(index.groups.map((g) => g.rootAbs)).toEqual([join(project, "groups", "api")]);
    });

    it("emits step and event globs Vite can resolve from the importing module", async () => {
      const code = await transformFrom(viteRoot, join(viteRoot, "features", "root.feature"));
      // The feature lives in tests/features, so the project folders are two levels up. A leading
      // slash would make Vite resolve against its own root (tests/), so none may appear.
      expect(code).toMatch(/import\.meta\.glob\(\["\.\.\/\.\.\/steps\/[^"]*"\]/u);
      expect(code).toMatch(/import\.meta\.glob\(\["\.\.\/\.\.\/events\/[^"]*"\]/u);
      const globCalls = code.split("\n").filter((line) => line.includes("import.meta.glob("));
      expect(globCalls).toHaveLength(2);
      for (const line of globCalls) {
        expect(line).not.toContain(project.replace(/\\/gu, "/"));
      }
    });
  });
});
