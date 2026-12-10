import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";

import { withStringGroups } from "@autometa/test-builder";
import { createStepArgumentMatcher } from "../scenario-runner";

describe("createStepArgumentMatcher", () => {
  it("handles an earlier async transform's rejection when a later transform throws", async () => {
    const registry = new ParameterTypeRegistry();
    registry.defineParameterType(
      new ParameterType("slow", /slow/, null, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error("slow failed");
      })
    );
    registry.defineParameterType(
      new ParameterType("broken", /broken/, null, () => {
        throw new Error("broken failed");
      })
    );
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const match = createStepArgumentMatcher<unknown>("a {slow} then a {broken}", registry);
      expect(() => match("a slow then a broken", {})).toThrow("broken failed");
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", record);
    }
  });

  it("returns every converted value, promises included, when no transform throws", async () => {
    const registry = new ParameterTypeRegistry();
    registry.defineParameterType(new ParameterType("later", /later/, null, async () => "done"));
    const match = createStepArgumentMatcher<unknown>("{int} and {later}", registry);
    const [count, later] = match("3 and later", {});
    expect(count).toBe(3);
    await expect(later).resolves.toBe("done");
  });

  describe("a RegExp with string groups (suite-tree steps, D-100 1.2)", () => {
    const codes = (): ParameterTypeRegistry => {
      const registry = new ParameterTypeRegistry();
      registry.defineParameterType(new ParameterType("code", /\d{3}/, null, (value: string) => `converted ${value}`, true, false));
      return registry;
    };

    it("gives every capture group as a string, with no parameter type converting it", () => {
      const pattern = /^order (\d{3})$/;
      expect(createStepArgumentMatcher<unknown>(withStringGroups(pattern), codes())("order 042", {})).toEqual(["042"]);
      // The same pattern without the mark is Cucumber's: a group whose pattern is a type's is converted by it.
      expect(createStepArgumentMatcher<unknown>(pattern, codes())("order 042", {})).toEqual(["converted 042"]);
    });

    it("gives a group that looks like {int} as the text it matched", () => {
      const match = createStepArgumentMatcher<unknown>(withStringGroups(/^a (-?\d+) cup$/), new ParameterTypeRegistry());
      expect(match("a -3 cup", {})).toEqual(["-3"]);
    });

    it("gives an optional group that did not take part as undefined", () => {
      const match = createStepArgumentMatcher<unknown>(withStringGroups(/^(a)(?: (b))?$/), codes());
      expect(match("a", {})).toEqual(["a", undefined]);
      expect(match("a b", {})).toEqual(["a", "b"]);
    });

    it("keeps flags other than g and y: an i flag matches any case", () => {
      const match = createStepArgumentMatcher<unknown>(withStringGroups(/^ORDER (\d+)$/i), codes());
      expect(match("order 5", {})).toEqual(["5"]);
    });

    it("fails a text that does not match, as an expression does", () => {
      const match = createStepArgumentMatcher<unknown>(withStringGroups(/^order (\d+)$/), codes());
      expect(() => match("coffee", {})).toThrow("Step 'coffee' did not match expression /^order (\\d+)$/");
    });

    it("marks a copy, so the author's pattern and any other RegExp keep Cucumber's conversion", () => {
      const pattern = /^order (\d{3})$/;
      const marked = withStringGroups(pattern);
      expect(marked).not.toBe(pattern);
      expect(marked.source).toBe(pattern.source);
      expect(marked.flags).toBe(pattern.flags);
      expect(createStepArgumentMatcher<unknown>(pattern, codes())("order 042", {})).toEqual(["converted 042"]);
    });
  });
});
