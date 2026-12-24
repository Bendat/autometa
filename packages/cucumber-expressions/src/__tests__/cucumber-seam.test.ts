import { CucumberExpression } from "@cucumber/cucumber-expressions";
import { afterEach, describe, expect, it } from "vitest";

import { applyCucumberExtensions, resetCucumberExtensions } from "../extensions";

/* The `u` flag is kept by wrapping a private method of CucumberExpression. An upgrade that changes it must not pass silently. */

const prototype = CucumberExpression.prototype as unknown as { rewriteToRegex?: unknown };
const rewrite = prototype.rewriteToRegex;

afterEach(() => {
  resetCucumberExtensions();
  prototype.rewriteToRegex = rewrite;
  applyCucumberExtensions();
});

describe("the private method of Cucumber that the u flag depends on", () => {
  it("is there, taking one node", () => {
    resetCucumberExtensions();
    expect(prototype.rewriteToRegex).toBeTypeOf("function");
    expect((prototype.rewriteToRegex as (node: unknown) => unknown).length).toBe(1);
  });

  it.each([
    ["removed", undefined],
    ["given another signature", (_node: unknown, _flags: unknown) => ""],
    ["no longer what builds the expression's RegExp", (_node: unknown) => "nothing"],
  ])("is refused at load, loudly, when %s", (_case, replacement) => {
    resetCucumberExtensions();
    prototype.rewriteToRegex = replacement;

    expect(() => applyCucumberExtensions()).toThrow(/Internal error.*rewriteToRegex.*@cucumber\/cucumber-expressions/u);
    expect(prototype.rewriteToRegex).toBe(replacement);
  });
});
