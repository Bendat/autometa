import { ParameterType, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";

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
});
