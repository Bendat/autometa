import { describe, expect, it } from "vitest";
import { rules } from ".";

describe("rule registry", () => {
  it("gives every rule a unique kebab-case name", () => {
    const names = rules.map((rule) => rule.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/);
  });

  it("names the decision each rule implements", () => {
    for (const rule of rules) {
      expect(rule.since).toMatch(/^D-\d+$/);
      expect(rule.description.length).toBeGreaterThan(10);
    }
  });
});
