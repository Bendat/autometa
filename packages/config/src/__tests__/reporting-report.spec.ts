import { describe, expect, it } from "vitest";

import { defineConfig } from "../config";
import { REPORT_ACCENTS, ReporterSchema } from "../schema";
import { findUnknownConfigKeys } from "../unknown-keys";

const base = {
  runner: "vitest" as const,
  roots: { features: ["features"], steps: ["steps"] },
};

describe("reporting.report.accent", () => {
  it("lists the accents the report offers, indigo first", () => {
    expect(REPORT_ACCENTS).toEqual(["indigo", "blue", "cyan", "ink", "plum", "magenta", "orange"]);
  });

  it("accepts every accent name", () => {
    for (const accent of REPORT_ACCENTS) {
      expect(ReporterSchema.parse({ report: { accent } })).toEqual({ report: { accent } });
    }
  });

  it("fails an unknown accent with the config's usual error, and lists the valid names", () => {
    expect(() => defineConfig({ default: { ...base, reporting: { report: { accent: "teal" as never } } } })).toThrow(
      /indigo.*blue.*cyan.*ink.*plum.*magenta.*orange/s
    );
    const result = ReporterSchema.safeParse({ report: { accent: "teal" } });
    expect(result.success).toBe(false);
    const issue = result.success ? undefined : result.error.issues[0];
    expect(issue?.path).toEqual(["report", "accent"]);
    expect(issue?.code).toBe("invalid_enum_value");
  });

  it("fails an unknown accent in an environment, too", () => {
    expect(() =>
      defineConfig({
        default: base,
        environments: { ci: { reporting: { report: { accent: "Orange" as never } } } },
      })
    ).toThrow(/Invalid enum value/);
  });

  it("is not set unless the config sets it, so the report keeps its own default", () => {
    expect(defineConfig({ default: base }).resolve().config.reporting?.report?.accent).toBeUndefined();
  });

  it("is overridden by an environment, and kept next to the other reporting keys", () => {
    const config = defineConfig({
      default: {
        ...base,
        reporting: { report: { accent: "blue" }, redact: ["CAFE_RELAY_ADDRESS"], terminal: { logs: "all" } },
      },
      environments: { ci: { reporting: { report: { accent: "orange" } } }, quiet: { reporting: { redact: ["X_Y"] } } },
      environment: (env) => env.byLiteral("ci"),
    });
    const ci = config.resolve().config.reporting;
    expect(ci?.report).toEqual({ accent: "orange" });
    expect(ci?.redact).toEqual(["CAFE_RELAY_ADDRESS"]);
    expect(ci?.terminal).toEqual({ logs: "all" });
    // An environment that does not mention the accent keeps the default's.
    const quiet = config.resolve({ environment: "quiet" }).config.reporting;
    expect(quiet?.report).toEqual({ accent: "blue" });
  });

  it("is a known key, and a misspelling of it is reported", () => {
    const keys = (reporting: object): string[] =>
      findUnknownConfigKeys({ default: { ...base, reporting } }).map((found) => found.path);
    expect(keys({ report: { accent: "blue" } })).toEqual([]);
    expect(keys({ report: { acent: "blue" } })).toEqual(["default.reporting.report.acent"]);
  });
});

describe("reporting.report.panels", () => {
  it("lists the modules that add tabs to the report", () => {
    expect(ReporterSchema.parse({ report: { panels: ["report/owners.mjs"] } })).toEqual({
      report: { panels: ["report/owners.mjs"] },
    });
  });

  it("refuses an empty path, and a value that is not a list of paths", () => {
    expect(ReporterSchema.safeParse({ report: { panels: [""] } }).success).toBe(false);
    expect(ReporterSchema.safeParse({ report: { panels: "report/owners.mjs" } }).success).toBe(false);
  });

  it("is set by an environment as a whole list, and the accent beside it is kept", () => {
    const config = defineConfig({
      default: { ...base, reporting: { report: { accent: "blue", panels: ["a.mjs", "b.mjs"] } } },
      environments: {
        ci: { reporting: { report: { panels: ["c.mjs"] } } },
        quiet: { reporting: { report: { accent: "plum" } } },
      },
    });
    expect(config.resolve({ environment: "ci" }).config.reporting?.report).toEqual({
      accent: "blue",
      panels: ["c.mjs"],
    });
    expect(config.resolve({ environment: "quiet" }).config.reporting?.report).toEqual({
      accent: "plum",
      panels: ["a.mjs", "b.mjs"],
    });
  });

  it("is a known key, and a misspelling of it is reported", () => {
    const keys = (reporting: object): string[] =>
      findUnknownConfigKeys({ default: { ...base, reporting } }).map((found) => found.path);
    expect(keys({ report: { panels: ["a.mjs"] } })).toEqual([]);
    expect(keys({ report: { panel: ["a.mjs"] } })).toEqual(["default.reporting.report.panel"]);
  });
});
