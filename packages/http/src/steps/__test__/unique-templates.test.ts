import { describe, expect, it } from "vitest";

import { refuseBadFunctions } from "../functions";
import { resolveTemplate, validateTemplatePlaceholders, type TemplateRuntimeContext } from "../templates";

/**
 * `#(unique)`, `#(uniqueInt)` and the same with a name (`#(unique('order'))`): the scenario's `unique` member, so a name
 * written in a mapping is the value a step reads with `unique.id('order')` (U1).
 */

/** A `unique` that counts, and keeps a name for the scenario, as the world's does. */
const scenarioUnique = () => {
  let next = 0;
  const ids = new Map<string, string>();
  const ints = new Map<string, number>();
  return {
    id: (name?: string): string => {
      if (name === undefined) return `id-${next++}`;
      if (!ids.has(name)) ids.set(name, `id-${next++}`);
      return ids.get(name) as string;
    },
    int: (name?: string): number => {
      if (name === undefined) return 1000 + next++;
      if (!ints.has(name)) ints.set(name, 1000 + next++);
      return ints.get(name) as number;
    },
  };
};

const context = (unique: NonNullable<TemplateRuntimeContext["unique"]> = scenarioUnique()): TemplateRuntimeContext => ({
  args: {},
  hasTable: false,
  hasDocString: false,
  env: {},
  stepLabel: "I place an order",
  getResponse: () => undefined,
  unique,
});

/** A world that has no `unique`: not a suite tree's. */
const withoutUnique = (): TemplateRuntimeContext => {
  const { unique: _unique, ...rest } = context();
  void _unique;
  return rest;
};

const validation = { stepLabel: "I place an order", argNames: new Set<string>(), responseKeys: new Set<string>() };

describe("#(unique) and #(uniqueInt)", () => {
  it("are an id and an integer, a new one each time without a name", () => {
    const resolved = resolveTemplate({ a: "#(unique)", b: "#(unique)", n: "#(uniqueInt)", m: "#(uniqueInt)" }, context()) as Record<string, unknown>;
    expect(resolved["a"]).toBe("id-0");
    expect(resolved["b"]).toBe("id-1");
    expect(resolved["n"]).toBe(1002);
    expect(resolved["m"]).toBe(1003);
    expect(typeof resolved["n"]).toBe("number");
  });

  it("with a name are the scenario's value for the name: the same wherever the name is written, and a number stays a number", () => {
    const unique = scenarioUnique();
    const resolved = resolveTemplate(
      { id: "#(unique('order'))", again: "#(unique('order'))", other: "#(unique('customer'))", text: "ord-#(unique('order'))", count: "#(uniqueInt('order'))" },
      context(unique)
    ) as Record<string, unknown>;
    expect(resolved["id"]).toBe("id-0");
    expect(resolved["again"]).toBe("id-0");
    expect(resolved["other"]).toBe("id-1");
    expect(resolved["text"]).toBe("ord-id-0");
    expect(resolved["count"]).toBe(1002);
    // What a step reads by the same name is the same value.
    expect(unique.id("order")).toBe("id-0");
    expect(unique.int("order")).toBe(1002);
  });

  it("accept a name written with spaces around the call", () => {
    expect(resolveTemplate("#( unique( 'order' ) )", context())).toBe("id-0");
  });

  it("are validated where the step is written: no property path, at most one name and that a text", () => {
    expect(validateTemplatePlaceholders({ a: "#(unique)", b: "#(uniqueInt)", c: "#(unique('order'))", d: "#(uniqueInt('order'))", e: "x-#(unique())" }, validation).envKeys).toEqual([]);
    expect(() => validateTemplatePlaceholders({ a: "#(unique.id)" }, validation)).toThrowError(/AM4502.*"#\(unique\)" takes no property path/);
    expect(() => validateTemplatePlaceholders({ a: "#(uniqueInt.x)" }, validation)).toThrowError(/AM4502.*"#\(uniqueInt\)" takes no property path/);
    expect(() => validateTemplatePlaceholders({ a: "#(unique('a', 'b'))" }, validation)).toThrowError(/AM4502.*takes one name/);
    expect(() => validateTemplatePlaceholders({ a: "#(unique(order))" }, validation)).toThrowError(/AM4502.*takes one name, written as text/);
    expect(() => validateTemplatePlaceholders({ a: "#(unique(5))" }, validation)).toThrowError(/AM4502.*takes one name, written as text/);
    expect(() => validateTemplatePlaceholders({ a: "#(uniqueInt('  '))" }, validation)).toThrowError(/AM4502.*takes one name/);
  });

  it("are validated the same way when a template is only resolved at run time (a technical step, a payload file)", () => {
    for (const written of ["#(uniqueInt(42))", "#(unique('a', 'b'))", "#(unique(env.NAME))", "#(unique('order').length)"]) {
      expect(() => resolveTemplate(written, context()), written).toThrow(/AM4502/);
    }
    expect(resolveTemplate("#(unique('order'))", context())).toBe("id-0");
  });

  it("are refused as a pack's own function, since the name is the package's", () => {
    expect(() => refuseBadFunctions({ unique: () => "x" }, { label: "defineHttpSteps" })).toThrowError(/AM4501.*"unique" is built in/);
    expect(() => refuseBadFunctions({ uniqueInt: () => 1 }, { label: "defineHttpSteps" })).toThrowError(/AM4501.*"uniqueInt" is built in/);
  });

  it("say so, with AM4503, when the world has no unique member", () => {
    expect(() => resolveTemplate("#(unique)", withoutUnique())).toThrowError(/AM4503.*"#\(unique\)".*no `unique`/);
    expect(() => resolveTemplate("#(uniqueInt('a'))", withoutUnique())).toThrowError(/AM4503.*"#\(uniqueInt\('a'\)\)".*no `unique`/);
  });
});
