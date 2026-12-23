import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { defineConfig } from "../config";
import { DEFAULT_SKIP_TAG, resolveSkipTag } from "../tag-expression";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("test.skipTag", () => {
  it("is kept as written, and is unset by default", () => {
    const config = defineConfig({ default: { ...base, test: { skipTag: "@later" } } });
    expect(config.resolve().config.test?.skipTag).toBe("@later");
    expect(defineConfig({ default: base }).resolve().config.test?.skipTag).toBeUndefined();
  });

  it("is @skip when the key is left out, and nothing when it is empty", () => {
    expect(DEFAULT_SKIP_TAG).toBe("@skip");
    expect(resolveSkipTag(undefined)).toBe("@skip");
    expect(resolveSkipTag("")).toBeUndefined();
    expect(resolveSkipTag("   ")).toBeUndefined();
    expect(resolveSkipTag(" @later or @wip ")).toBe("@later or @wip");
  });

  it("accepts an empty value, which turns it off", () => {
    expect(defineConfig({ default: { ...base, test: { skipTag: "" } } }).resolve().config.test?.skipTag).toBe("");
  });

  it("refuses an expression that does not parse", () => {
    expect(() => defineConfig({ default: { ...base, test: { skipTag: "@a and" } } })).toThrow(ZodError);
  });

  it("an environment overrides it, an empty value included", () => {
    const config = defineConfig({
      default: { ...base, test: { skipTag: "@later", timeout: 5000 } },
      environments: { ci: { test: { skipTag: "" } } },
    });
    expect(config.resolve({ environment: "ci" }).config.test).toEqual({ skipTag: "", timeout: 5000 });
  });
});
