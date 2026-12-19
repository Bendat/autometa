import { describe, expect, it } from "vitest";

import { defineConfig, SERIAL_BLANK_CODE, serialEntryPath } from "../config";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.serial", () => {
  it("is a list of paths or globs, kept as written", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["src/groups/billing", "features/till-*.feature"] } } });
    expect(config.resolve().config.test).toEqual({ serial: ["src/groups/billing", "features/till-*.feature"] });
  });

  it("is unset by default", () => {
    expect(defineConfig({ default: base }).resolve().config.test?.serial).toBeUndefined();
  });

  it("may be an empty list", () => {
    const config = defineConfig({ default: { ...base, test: { serial: [] } } });
    expect(config.resolve().config.test?.serial).toEqual([]);
  });

  it("merges over the default in an environment, as the other test settings do", () => {
    const config = defineConfig({
      default: { ...base, test: { serial: ["a"], timeout: 5000 } },
      environments: { ci: { test: { serial: ["a", "b"] } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ serial: ["a", "b"], timeout: 5000 });
    expect(config.resolve().config.test).toEqual({ serial: ["a"], timeout: 5000 });
  });

  it.each([["billing"], [5], [[1]]])("refuses %j", (serial) => {
    expect(() => defineConfig({ default: { ...base, test: { serial: serial as never } } })).toThrow();
  });

  it("keeps an entry for the project root as written", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["./", "."] } } });
    expect(config.resolve().config.test?.serial).toEqual(["./", "."]);
  });

  it.each([[""], ["   "], ["/"], ["//"], [" / "]])("refuses the blank entry %j with AM1029 when the config resolves", (entry) => {
    const config = defineConfig({ default: { ...base, test: { serial: ["billing", entry] } } });
    expect(() => config.resolve()).toThrow(expect.objectContaining({ code: SERIAL_BLANK_CODE, exitCode: 2, message: expect.stringContaining("test.serial[1]") }));
    expect(SERIAL_BLANK_CODE).toBe("AM1029");
  });

  it("refuses a blank entry that an environment brings", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["billing"] } }, environments: { ci: { test: { serial: [" "] } } } });
    expect(config.resolve().config.test?.serial).toEqual(["billing"]);
    expect(() => config.resolve({ environment: "ci" })).toThrow(expect.objectContaining({ code: "AM1029" }));
  });

  describe("serialEntryPath: the path an entry names, relative to the project root", () => {
    it.each([
      ["billing", "billing"],
      ["billing/", "billing"],
      ["./billing", "billing"],
      [" ./billing// ", "billing"],
      ["features/till-*.feature", "features/till-*.feature"],
      ["./", "."],
      [".", "."],
      ["././", "."],
    ])("reads %j as %j", (entry, path) => {
      expect(serialEntryPath(entry)).toBe(path);
    });

    it.each([[""], ["  "], ["/"], ["///"]])("reads %j as no path", (entry) => {
      expect(serialEntryPath(entry)).toBeUndefined();
    });
  });

  it("is not an unknown key", () => {
    const config = defineConfig({ default: { ...base, test: { serial: ["a"] } } });
    expect(findUnknownConfigKeys(config.source ?? { default: base })).toEqual([]);
  });
});

describe("serialEntryPath on long runs of slashes", () => {
  it("trims a long run of trailing slashes and keeps the path", () => {
    expect(serialEntryPath(`features${"/".repeat(50_000)}`)).toBe("features");
  });

  it("keeps a path with many inner slashes and no trailing slash", () => {
    const entry = `${"a/".repeat(25_000)}b`;
    expect(serialEntryPath(entry)).toBe(entry);
  });
});
