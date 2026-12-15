import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { ReporterSchema } from "../schema";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("reporting.mask", () => {
  it("takes names of headers and query parameters and JSON field paths", () => {
    const mask = { headers: ["x-session-id"], query: ["api_token"], fields: ["**.password", "data.card.number"] };
    expect(ReporterSchema.parse({ mask })).toEqual({ mask });
  });

  it("refuses reveal with a coded error, because config is the widest scope", () => {
    const result = ReporterSchema.safeParse({ mask: { fields: ["password"], reveal: { fields: ["password"] } } });
    expect(result.success).toBe(false);
    const message = result.success ? "" : result.error.issues[0]?.message ?? "";
    expect(message).toMatch(/^AM4115: /);
    expect(message).toContain("reveal");
    expect(() => defineConfig({ default: { ...base, reporting: { mask: { reveal: { query: ["sig"] } } } as never } })).toThrow(/AM4115/);
  });

  it("refuses where, which only a client or a request can say, with the same code", () => {
    expect(() => defineConfig({ default: { ...base, reporting: { mask: { where: "POST /v1/sessions", fields: ["a"] } } as never } })).toThrow(/AM4115/);
  });

  it("refuses an entry that is not a name or a path", () => {
    expect(ReporterSchema.safeParse({ mask: { headers: [""] } }).success).toBe(false);
    expect(ReporterSchema.safeParse({ mask: { fields: ["a..b"] } }).success).toBe(false);
    expect(ReporterSchema.safeParse({ mask: { headers: [3] } }).success).toBe(false);
  });

  it("adds an environment's names to the default's, so a profile never stops masking", () => {
    const config = defineConfig({
      default: { ...base, reporting: { mask: { fields: ["**.password"], headers: ["x-session-id"] } } },
      environments: { ci: { reporting: { mask: { fields: ["**.password", "data.pin"], query: ["api_token"] } } } },
      environment: (env) => env.byLiteral("ci"),
    });
    expect(config.resolve().config.reporting?.mask).toEqual({
      headers: ["x-session-id"],
      query: ["api_token"],
      fields: ["**.password", "data.pin"],
    });
    expect(config.resolve({ environment: "default" }).config.reporting?.mask).toEqual({
      headers: ["x-session-id"],
      fields: ["**.password"],
    });
  });

  it("copies the names when the config is built", () => {
    const fields = ["a"];
    const config = defineConfig({ default: { ...base, reporting: { mask: { fields } } } });
    fields.push("b");
    expect(config.resolve().config.reporting?.mask?.fields).toEqual(["a"]);
  });
});
