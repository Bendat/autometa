import { describe, expect, it } from "vitest";

import { defineConfig } from "..";

const roots = { features: ["features"], steps: ["steps"] };

describe("reporting.ciGroups", () => {
  it.each(["auto", "off", "github", "gitlab", "azure"] as const)("accepts %s", (ciGroups) => {
    const config = defineConfig({ default: { roots, reporting: { ciGroups } } });
    expect(config.current().reporting?.ciGroups).toBe(ciGroups);
  });

  it("refuses a provider it does not know", () => {
    expect(() =>
      defineConfig({ default: { roots, reporting: { ciGroups: "jenkins" as "off" } } }).current()
    ).toThrow(/ciGroups/u);
  });

  it("lets an environment replace it and otherwise keeps the default's", () => {
    const config = defineConfig({
      default: { roots, reporting: { ciGroups: "gitlab" } },
      environments: { quiet: { reporting: { ciGroups: "off" } }, other: { reporting: { redact: ["TOKEN"] } } },
    });
    expect(config.resolve({ environment: "quiet" }).config.reporting?.ciGroups).toBe("off");
    expect(config.resolve({ environment: "other" }).config.reporting?.ciGroups).toBe("gitlab");
  });
});
