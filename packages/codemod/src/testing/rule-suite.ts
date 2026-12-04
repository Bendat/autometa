import path from "node:path";
import { describe, expect, it } from "vitest";
import { transformText } from "../runner";
import type { Rule } from "../types";
import { loadFixtures } from "./fixtures";

/**
 * Registers the standard fixture tests for a rule: every input produces the
 * expected output and leftovers, and running the rule on its own output
 * changes nothing and reports the same leftovers.
 */
export function describeRuleFixtures(rule: Rule, ruleDirectory: string): void {
  const fixtures = loadFixtures(path.join(ruleDirectory, "__fixtures__"));
  describe(`${rule.name} fixtures`, () => {
    it("has fixtures", () => {
      expect(fixtures.length).toBeGreaterThan(0);
    });

    for (const fixture of fixtures) {
      describe(fixture.name, () => {
        it("transforms the input to the expected output", () => {
          const { output, leftovers } = transformText(fixture.input, [rule]);
          expect(output).toBe(fixture.output);
          expect(
            leftovers.map(({ code, line, column }) => ({ code, line, column }))
          ).toEqual(fixture.leftovers);
        });

        it("is idempotent", () => {
          const first = transformText(fixture.input, [rule]);
          const second = transformText(first.output, [rule]);
          expect(second.output).toBe(first.output);
          expect(second.leftovers.map((item) => item.code)).toEqual(
            first.leftovers.map((item) => item.code)
          );
        });
      });
    }
  });
}
