import { describe, expect, it } from "vitest";

import { DiagnosticError } from "@autometa/errors";

import { defineConfig, findUnknownConfigKeys } from "../index";
import type { ConfigDefinitionInput } from "../types";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("the openapi section", () => {
  it("is optional, and absent when not written", () => {
    expect(defineConfig({ default: base }).resolve().config.openapi).toBeUndefined();
  });

  it("holds the specs by name, each with a source and an optional validate", () => {
    const config = defineConfig({
      default: {
        ...base,
        openapi: {
          specs: {
            "back-office": { source: "specs/back-office.yaml" },
            vendor: { source: "specs/vendor.json", validate: "warn" },
          },
        },
      },
    });
    expect(config.resolve().config.openapi).toEqual({
      specs: {
        "back-office": { source: "specs/back-office.yaml" },
        vendor: { source: "specs/vendor.json", validate: "warn" },
      },
    });
  });

  it("rejects a spec without a source, a bad validate value and a name that cannot be a folder", () => {
    const parse = (openapi: unknown) => () => defineConfig({ default: { ...base, openapi } as never });
    expect(parse({ specs: { a: {} } })).toThrow(/source/);
    expect(parse({ specs: { a: { source: "" } } })).toThrow(/source/);
    expect(parse({ specs: { a: { source: "a.yaml", validate: "ignore" } } })).toThrow(/validate/);
    expect(parse({ specs: { "../a": { source: "a.yaml" } } })).toThrow(/letters, digits/);
    expect(parse({ specs: { "": { source: "a.yaml" } } })).toThrow(/letters, digits/);
    expect(parse({ specs: { a: { source: "a.yaml" } } })).not.toThrow();
  });

  it("lets an environment change one spec and leaves the rest", () => {
    const config = defineConfig({
      default: {
        ...base,
        openapi: { specs: { a: { source: "specs/a.yaml" }, b: { source: "specs/b.yaml", validate: "warn" } } },
      },
      environments: {
        staging: { openapi: { specs: { a: { source: "specs/a.staging.yaml" } } } },
        lenient: { openapi: { specs: { a: { validate: "warn" } } } },
        extra: { openapi: { specs: { c: { source: "specs/c.yaml" } } } },
        empty: { openapi: {} },
      },
    });
    expect(config.resolve({ environment: "staging" }).config.openapi?.specs).toEqual({
      a: { source: "specs/a.staging.yaml" },
      b: { source: "specs/b.yaml", validate: "warn" },
    });
    expect(config.resolve({ environment: "lenient" }).config.openapi?.specs).toEqual({
      a: { source: "specs/a.yaml", validate: "warn" },
      b: { source: "specs/b.yaml", validate: "warn" },
    });
    expect(Object.keys(config.resolve({ environment: "extra" }).config.openapi?.specs ?? {})).toEqual(["a", "b", "c"]);
    expect(config.resolve({ environment: "empty" }).config.openapi?.specs).toEqual(config.resolve().config.openapi?.specs);
  });

  it("adds a spec in an environment that has none by default", () => {
    const config = defineConfig({
      default: base,
      environments: { ci: { openapi: { specs: { a: { source: "specs/a.yaml" } } } }, none: { openapi: { specs: {} } } },
    });
    expect(config.resolve({ environment: "ci" }).config.openapi).toEqual({ specs: { a: { source: "specs/a.yaml" } } });
    expect(config.resolve({ environment: "none" }).config.openapi).toBeUndefined();
  });

  it("rejects names that share an output folder, in one section and after an environment merges (AM4417)", () => {
    const parse = (openapi: unknown) => () => defineConfig({ default: { ...base, openapi } as never });
    expect(parse({ specs: { cafe: { source: "a.yaml" }, Cafe: { source: "b.yaml" } } })).toThrow(/AM4417/);
    expect(parse({ specs: { cafe: { source: "a.yaml" }, "cafe.": { source: "b.yaml" } } })).toThrow(/AM4417/);
    const config = defineConfig({
      default: { ...base, openapi: { specs: { cafe: { source: "specs/a.yaml" } } } },
      environments: { ci: { openapi: { specs: { Cafe: { source: "specs/b.yaml" } } } } },
    });
    expect(() => config.resolve({ environment: "ci" })).toThrow(/AM4417/);
  });

  it("raises the shared folder after a merge as a DiagnosticError with exit code 2 (AM4417)", () => {
    const config = defineConfig({
      default: { ...base, openapi: { specs: { cafe: { source: "specs/a.yaml" } } } },
      environments: { ci: { openapi: { specs: { Cafe: { source: "specs/b.yaml" } } } } },
    });
    let error: unknown;
    try {
      config.resolve({ environment: "ci" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error).toMatchObject({ code: "AM4417", exitCode: 2, name: "DiagnosticError" });
    expect((error as DiagnosticError).message).toMatch(/^AM4417: The OpenAPI specs "cafe" and "Cafe" would generate into the same folder/);
    expect((error as DiagnosticError).detail).toMatch(/^The OpenAPI specs "cafe" and "Cafe"/);
  });

  it("refuses an environment that adds a spec without saying where it is", () => {
    const config = defineConfig({ default: base, environments: { ci: { openapi: { specs: { a: { validate: "warn" } } } } } });
    expect(() => config.resolve({ environment: "ci" })).toThrow(
      'AM4416: openapi.specs.a has no "source". Give the spec file in the default config, or in the environment that adds "a".'
    );
  });

  it("raises the missing source as a DiagnosticError with exit code 2 (AM4416)", () => {
    const config = defineConfig({ default: base, environments: { ci: { openapi: { specs: { a: { validate: "warn" } } } } } });
    let error: unknown;
    try {
      config.resolve({ environment: "ci" });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error).toMatchObject({ code: "AM4416", exitCode: 2 });
    expect((error as DiagnosticError).detail).toMatch(/^openapi\.specs\.a has no "source"\./);
  });

  it("does not share the specs with the config it was resolved from", () => {
    const config = defineConfig({ default: { ...base, openapi: { specs: { a: { source: "specs/a.yaml" } } } } });
    const first = config.resolve().config.openapi;
    const second = config.resolve().config.openapi;
    expect(first).toEqual(second);
    expect(first?.specs).not.toBe(second?.specs);
  });

  it("finds a misspelt key inside it", () => {
    const keys = (input: unknown) => findUnknownConfigKeys(input as ConfigDefinitionInput).map((entry) => entry.path);
    expect(keys({ default: { ...base, openapi: { spec: {}, specs: { a: { source: "a.yaml", validte: "warn" } } } } })).toEqual([
      "default.openapi.spec",
      "default.openapi.specs.a.validte",
    ]);
    expect(keys({ default: base, environments: { ci: { openapi: { specs: { a: { sourc: "x" } } } } } })).toEqual([
      "environments.ci.openapi.specs.a.sourc",
    ]);
  });
});
