import { describe, expect, it } from "vitest";

import { defineConfig, findUnknownConfigKeys } from "../index";
import type { ConfigDefinitionInput } from "../types";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

const keysOf = (input: unknown) =>
  findUnknownConfigKeys(input as ConfigDefinitionInput).map((entry) => entry.path);

describe("findUnknownConfigKeys", () => {
  it("finds nothing in a valid config", () => {
    expect(
      keysOf({
        default: {
          ...base,
          test: { timeout: [5, "s"], tagFilter: "@smoke" },
          modules: {
            stepScoping: "scoped",
            discover: "groups",
            groups: { orders: { root: "orders", modules: ["a", { name: "b", submodules: ["c"] }] } },
          },
          logging: { http: true },
          builder: { format: "esm", hooks: { before: [() => undefined] } },
        },
        environments: { ci: { roots: { features: ["ci"] } } },
        environment: () => undefined,
      })
    ).toEqual([]);
  });

  it("accepts custom roots through the catchall", () => {
    expect(keysOf({ default: { ...base, roots: { ...base.roots, fixtures: ["fixtures"] } } })).toEqual([]);
  });

  it("reports an unknown key in default with its path, parent and the known keys", () => {
    const [found] = findUnknownConfigKeys({ default: { ...base, reportting: {} } } as never);
    expect(found).toMatchObject({
      key: "reportting",
      path: "default.reportting",
      parent: "default",
    });
    expect(found?.known).toEqual(expect.arrayContaining(["runner", "reporting", "modules"]));
  });

  it("reports unknown keys at depth", () => {
    expect(
      keysOf({
        default: {
          ...base,
          modules: { stepScopping: "scoped", groups: { g: { root: "g", modules: ["m"], extra: 1 } } },
          test: { tagFilters: "@a" },
          builder: { hooks: { befor: [] } },
          reporting: { terminal: { logz: "all" } },
        },
      })
    ).toEqual([
      "default.modules.stepScopping",
      "default.modules.groups.g.extra",
      "default.test.tagFilters",
      "default.builder.hooks.befor",
      "default.reporting.terminal.logz",
    ]);
  });

  it("reports reporting.hierarchical, which the terminal report replaced", () => {
    const [found] = findUnknownConfigKeys({
      default: { ...base, reporting: { hierarchical: { bufferOutput: false } } },
    } as never);
    expect(found).toMatchObject({ key: "hierarchical", path: "default.reporting.hierarchical", parent: "default.reporting" });
    expect(found?.known).toEqual(expect.arrayContaining(["terminal", "redact", "report"]));
    expect(found?.known).not.toContain("hierarchical");
  });

  it("reports unknown keys in module declarations and array items", () => {
    expect(
      keysOf({
        default: {
          ...base,
          modules: {
            groups: { g: { root: "g", modules: [{ name: "a", submodule: ["b"] }] } },
          },
        },
      })
    ).toEqual(["default.modules.groups.g.modules[0].submodule"]);
  });

  it("checks environments against the partial schema", () => {
    expect(
      keysOf({ default: base, environments: { ci: { runnr: "jest", roots: { features: ["x"] } } } })
    ).toEqual(["environments.ci.runnr"]);
  });

  it("reports unknown top-level keys", () => {
    const [found] = findUnknownConfigKeys({ default: base, enviroments: {} } as never);
    expect(found).toMatchObject({ key: "enviroments", path: "enviroments", parent: "" });
    expect(found?.known).toEqual(["default", "environments", "environment"]);
  });

  it("looks inside the object form of a timeout", () => {
    expect(keysOf({ default: { ...base, test: { timeout: { value: 1, unitt: "s" } } } })).toEqual([
      "default.test.timeout.unitt",
    ]);
  });
});

describe("env requirements", () => {
  it("knows both object forms, nested, and still finds a misspelt key in either", () => {
    const requirements = {
      one: "KEY",
      all: { allOf: ["A", "B"] },
      any: { anyOf: ["A", { allOf: ["B", { anyOf: ["C", "D"] }] }] },
    };
    expect(keysOf({ default: { ...base, env: { requirements, onMissing: "skip" } } })).toEqual([]);
    expect(keysOf({ default: { ...base, env: { requirements: { bad: { anyOff: ["A"] } } } } })).toEqual([
      "default.env.requirements.bad.anyOff",
    ]);
  });
});

describe("Config.source", () => {
  it("keeps the raw input, including keys the schema strips", () => {
    const input = { default: { ...base, reportting: {} } };
    const config = defineConfig(input as never);
    expect(config.source).toBe(input);
    expect(findUnknownConfigKeys(config.source as ConfigDefinitionInput)).toHaveLength(1);
  });

  it("still strips unknown keys from the resolved config", () => {
    const config = defineConfig({ default: { ...base, reportting: {} } } as never);
    expect(config.resolve().config).not.toHaveProperty("reportting");
  });
});
