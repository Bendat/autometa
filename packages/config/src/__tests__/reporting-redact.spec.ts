import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { ReporterSchema } from "../schema";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("reporting.redact (D-96 item 3)", () => {
  it("accepts environment variable names", () => {
    expect(ReporterSchema.parse({ redact: ["CAFE_RELAY_ADDRESS", "_PRIVATE2", "lower_case"] })).toEqual({
      redact: ["CAFE_RELAY_ADDRESS", "_PRIVATE2", "lower_case"],
    });
  });

  it("rejects a value that is not a name, and says the entry is a name, not a value", () => {
    const result = ReporterSchema.safeParse({ redact: ["my secret value"] });
    expect(result.success).toBe(false);
    const message = result.success ? "" : result.error.issues[0]?.message ?? "";
    expect(message).toContain("environment variable names");
    expect(message).toContain("not values");
    expect(message).not.toContain("my secret value");
  });

  it("rejects a name that starts with a digit or contains a dash", () => {
    expect(ReporterSchema.safeParse({ redact: ["1CAFE"] }).success).toBe(false);
    expect(ReporterSchema.safeParse({ redact: ["CAFE-RELAY"] }).success).toBe(false);
  });

  it("refuses a bad entry at config load, in the default block and in an environment", () => {
    expect(() =>
      defineConfig({ default: { ...base, reporting: { redact: ["tok-live-123456"] } } })
    ).toThrow(/environment variable names/);
    expect(() =>
      defineConfig({
        default: base,
        environments: { ci: { reporting: { redact: ["has a space"] } } },
      })
    ).toThrow(/environment variable names/);
  });

  it("concatenates an environment's names onto the default's, without duplicates, so a profile never stops masking", () => {
    const config = defineConfig({
      default: { ...base, reporting: { redact: ["CAFE_RELAY_ADDRESS", "CAFE_SHARED"] } },
      environments: { ci: { reporting: { redact: ["CAFE_SHARED", "CAFE_CI_HOST"] } } },
      environment: (env) => env.byLiteral("ci"),
    });
    expect(config.resolve().config.reporting?.redact).toEqual(["CAFE_RELAY_ADDRESS", "CAFE_SHARED", "CAFE_CI_HOST"]);
    expect(config.resolve({ environment: "default" }).config.reporting?.redact).toEqual([
      "CAFE_RELAY_ADDRESS",
      "CAFE_SHARED",
    ]);
  });

  it("keeps the default's names when an environment does not mention them", () => {
    const config = defineConfig({
      default: { ...base, reporting: { redact: ["CAFE_RELAY_ADDRESS"], hierarchical: { bufferOutput: true } } },
      environments: { ci: { reporting: { hierarchical: { bufferOutput: false } } } },
      environment: (env) => env.byLiteral("ci"),
    });
    const resolved = config.resolve().config.reporting;
    expect(resolved?.redact).toEqual(["CAFE_RELAY_ADDRESS"]);
    expect(resolved?.hierarchical?.bufferOutput).toBe(false);
  });

  it("copies the names when the config is built, so a later change to the input does not reach it", () => {
    const names = ["CAFE_RELAY_ADDRESS"];
    const config = defineConfig({ default: { ...base, reporting: { redact: names } } });
    names.push("CAFE_OTHER");
    expect(config.resolve().config.reporting?.redact).toEqual(["CAFE_RELAY_ADDRESS"]);
  });
});
