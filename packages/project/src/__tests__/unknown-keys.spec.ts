import { defineConfig } from "@autometa/config";
import { describe, expect, it } from "vitest";

import { checkUnknownKeys, suggestKey } from "../index";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

const check = (extra: Record<string, unknown>, strict = false) =>
  checkUnknownKeys(defineConfig({ default: { ...base, ...extra } } as never), {
    strict,
    configPath: "/repo/autometa.config.ts",
  });

describe("suggestKey", () => {
  const known = ["runner", "test", "roots", "modules", "shim", "events", "builder", "logging", "reporting"];

  it.each([
    ["reportting", "reporting"],
    ["Runner", "runner"],
    ["rotos", "roots"],
    ["moduels", "modules"],
    ["evnets", "events"],
    ["loging", "logging"],
  ])("suggests %s -> %s", (typo, expected) => {
    expect(suggestKey(typo, known)).toBe(expected);
  });

  it.each(["foo", "experimental", "xyz", "reporter-settings"])("gives no suggestion for %s", (key) => {
    expect(suggestKey(key, known)).toBeUndefined();
  });

  it("does not match very short keys loosely", () => {
    expect(suggestKey("ab", ["runner", "test"])).toBeUndefined();
  });

  it("prefers the nearest key", () => {
    expect(suggestKey("stepscoping", ["stepScoping", "stepScopingX"])).toBe("stepScoping");
  });
});

describe("checkUnknownKeys", () => {
  it("returns nothing for a valid config and for a config without source", () => {
    expect(check({})).toEqual([]);
    expect(checkUnknownKeys({})).toEqual([]);
  });

  it("makes a likely misspelling an error with a did-you-mean hint", () => {
    expect(check({ modules: { stepScopping: "scoped" } })).toEqual([
      {
        code: "AM1004",
        severity: "error",
        message: 'Unknown config key "default.modules.stepScopping". Did you mean "default.modules.stepScoping"?',
        key: "default.modules.stepScopping",
        suggestion: "default.modules.stepScoping",
        configPath: "/repo/autometa.config.ts",
      },
    ]);
  });

  it("makes a key with no close match a warning", () => {
    expect(check({ experimental: true })).toEqual([
      {
        code: "AM1004",
        severity: "warning",
        message: 'Unknown config key "default.experimental" is ignored.',
        key: "default.experimental",
        configPath: "/repo/autometa.config.ts",
      },
    ]);
  });

  it("makes every unknown key an error under strict", () => {
    const [found] = check({ experimental: true }, true);
    expect(found?.severity).toBe("error");
    expect(found?.message).toBe(
      'Unknown config key "default.experimental" (--strict makes unknown keys errors).'
    );
  });

  it("checks environments and top-level keys", () => {
    const config = defineConfig({
      default: base,
      environments: { ci: { runnr: "jest" } },
      enviroments: {},
    } as never);
    expect(checkUnknownKeys(config).map((entry) => [entry.key, entry.severity, entry.suggestion])).toEqual([
      ["enviroments", "error", "environments"],
      ["environments.ci.runnr", "error", "environments.ci.runner"],
    ]);
  });
});
