import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineConfig } from "@autometa/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadModuleMock = vi.hoisted(() => vi.fn());

vi.mock("./module-loader", () => ({
  loadModule: loadModuleMock,
}));

import { loadExecutorConfig } from "./config";

describe("loadExecutorConfig tag override", () => {
  const saved = {
    AUTOMETA_TAGS: process.env.AUTOMETA_TAGS,
    CUCUMBER_FILTER_TAGS: process.env.CUCUMBER_FILTER_TAGS,
  };
  let cwd: string;

  beforeEach(() => {
    delete process.env.AUTOMETA_TAGS;
    delete process.env.CUCUMBER_FILTER_TAGS;
    cwd = mkdtempSync(join(tmpdir(), "autometa-config-tags-"));
    writeFileSync(join(cwd, "autometa.config.ts"), "export default {};\n");
    loadModuleMock.mockResolvedValue({
      default: defineConfig({
        default: {
          runner: "vitest",
          roots: { features: ["features"], steps: ["steps"] },
          test: { tagFilter: "not @wip" },
        },
      }),
    });
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("keeps test.tagFilter when no tags are given", async () => {
    const { resolved } = await loadExecutorConfig(cwd);
    expect(resolved.config.test?.tagFilter).toBe("not @wip");
  });

  it("applies the tags option (autometa run --tags) to the resolved config", async () => {
    process.env.AUTOMETA_TAGS = "@env";
    const { resolved } = await loadExecutorConfig(cwd, { tags: "@smoke and not @slow" });
    expect(resolved.config.test?.tagFilter).toBe("@smoke and not @slow");
  });

  it("ignores a blank tags option", async () => {
    const { resolved } = await loadExecutorConfig(cwd, { tags: "   " });
    expect(resolved.config.test?.tagFilter).toBe("not @wip");
  });

  describe("test.exclude", () => {
    beforeEach(() => {
      delete process.env.AUTOMETA_NO_EXCLUDE;
      loadModuleMock.mockResolvedValue({
        default: defineConfig({
          default: {
            runner: "vitest",
            roots: { features: ["features"], steps: ["steps"] },
            test: { tagFilter: "@api", exclude: "@wip" },
          },
        }),
      });
    });

    afterEach(() => {
      delete process.env.AUTOMETA_NO_EXCLUDE;
    });

    it("is kept when the tags option replaces the selection", async () => {
      const { resolved, dropped } = await loadExecutorConfig(cwd, { tags: "@smoke" });
      expect(resolved.config.test).toEqual({ tagFilter: "@smoke", exclude: "@wip" });
      expect(dropped).toBeUndefined();
    });

    it("is dropped by the noExclude option, and named as dropped", async () => {
      const { resolved, dropped } = await loadExecutorConfig(cwd, { tags: "@smoke", noExclude: true });
      expect(resolved.config.test).toEqual({ tagFilter: "@smoke" });
      expect(dropped).toBe("@wip");
    });

    it("is dropped by AUTOMETA_NO_EXCLUDE, and named as dropped", async () => {
      process.env.AUTOMETA_NO_EXCLUDE = "1";
      const { resolved, dropped } = await loadExecutorConfig(cwd);
      expect(resolved.config.test?.exclude).toBeUndefined();
      expect(dropped).toBe("@wip");
    });
  });
});
