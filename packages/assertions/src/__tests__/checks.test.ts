import { describe, expect, it } from "vitest";

import { assertionChecks, ensure, EnsureError } from "../index";
import { CHECK_CASES, REFUSED_CASES } from "./helpers/check-cases";

/* eslint-disable @typescript-eslint/no-explicit-any */

type Check = (...args: readonly unknown[]) => ReturnType<(typeof assertionChecks)["toEqual"]>;
const checkNamed = (name: string): Check => (assertionChecks as unknown as Record<string, Check>)[name] as Check;

/** What the built-in matcher throws for these arguments. */
function builtInFailure(name: string, args: readonly unknown[], negated: boolean): EnsureError | undefined {
  const [actual, ...rest] = args;
  const chain = ensure(actual) as unknown as Record<string, any>;
  try {
    (negated ? chain["not"] : chain)[name](...rest);
  } catch (error) {
    return error as EnsureError;
  }
  return undefined;
}

describe("assertionChecks", () => {
  it("is frozen and has one check for each matcher that compares values", () => {
    expect(Object.isFrozen(assertionChecks)).toBe(true);
    expect(Object.keys(assertionChecks).sort()).toEqual(CHECK_CASES.map((c) => c.name).sort());
  });

  describe.each(CHECK_CASES)("$name", ({ name, passing, failing }) => {
    it.each(passing.map((args) => [args]))("passes %j, and says why not under `.not` as the built-in does", (args) => {
      const verdict = checkNamed(name)(...args);
      expect(verdict.pass).toBe(true);
      const builtIn = builtInFailure(name, args, true);
      expect(builtIn?.message).toContain(`ensure(received).${name}(expected)\n${verdict.message(true)}`);
      expect(verdict.actual).toEqual(builtIn?.actual);
      expect(verdict.expected).toEqual(builtIn?.expected);
    });

    it.each(failing.map((args) => [args]))("fails %j with the built-in's message, diff and values", (args) => {
      const verdict = checkNamed(name)(...args);
      expect(verdict.pass).toBe(false);
      expect("actual" in verdict).toBe(true);
      const builtIn = builtInFailure(name, args, false);
      expect(builtIn?.message).toContain(`ensure(received).${name}(expected)\n${verdict.message(false)}`);
      expect(verdict.actual).toEqual(builtIn?.actual);
      expect(verdict.expected).toEqual(builtIn?.expected);
      expect(builtInFailure(name, args, true)).toBeUndefined();
    });
  });

  it.each(REFUSED_CASES.map(([name, args]) => ({ name, args })))(
    "$name throws the built-in's EnsureError for a call it cannot judge ($args)",
    ({ name, args }) => {
      const builtIn = builtInFailure(name, args, false);
      expect(builtIn).toBeInstanceOf(EnsureError);
      expect(() => checkNamed(name)(...args)).toThrow(EnsureError);
      expect(() => checkNamed(name)(...args)).toThrow(builtIn?.message as string);
    }
  );

  it("shows a diff in a failing comparison's message", () => {
    const message = assertionChecks.toEqual({ drink: "Latte" }, { drink: "Mocha" }).message(false);
    expect(message).toContain('-   "drink": "Mocha",');
    expect(message).toContain('+   "drink": "Latte",');
  });

  it("names the subject of a table check with its label", () => {
    const verdict = assertionChecks.toMatchTable([{ drink: "Latte" }], [{ drink: "Mocha" }], { label: "orders" });
    expect(verdict.message(false)).toContain("orders[0].drink: expected Mocha, received Latte");
  });

  it("reads an iterable subject once", () => {
    function* drinks(): Generator<string> {
      yield "Latte";
    }
    const verdict = assertionChecks.toContain(drinks(), "Latte");
    expect(verdict.pass).toBe(true);
    expect(verdict.message(true)).toContain("Expected value not to contain the item");
  });
});
