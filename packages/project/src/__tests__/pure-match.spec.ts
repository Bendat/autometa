import { ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it } from "vitest";
import { createExpressionCompiler, isParameterRegistry, registryFrom } from "../pure/match";

describe("compiling a step expression without running it", () => {
  const compile = createExpressionCompiler();

  it("matches a regular expression, with its own pattern or through the parameter types", () => {
    const own = compile({ kind: "regexp", source: "^(\\d+) cups$", flags: "", groups: "strings" } as never);
    const typed = compile({ kind: "regexp", source: "^(\\d+) cups$", flags: "" } as never);

    expect([own.matches("2 cups"), own.matches("cups")]).toEqual([true, false]);
    expect([typed.matches("2 cups"), typed.matches("cups")]).toEqual([true, false]);
  });

  it("stands in for a parameter type it does not know, and says so", () => {
    const compiled = compile({ kind: "cucumber", source: "a {drinkSize} {word}" } as never);

    expect(compiled).toMatchObject({ approximate: true });
    expect(compiled.matches("a large latte")).toBe(true);
  });

  it("treats an expression that does not compile as its own text, and says why", () => {
    const spec = { kind: "cucumber", source: "a (cup" } as never;
    const lenient = compile(spec);
    const exact = createExpressionCompiler(new ParameterTypeRegistry())(spec);

    expect(lenient.problem).toMatch(/\(column \d+\)$/u);
    expect(exact.problem).toBe(lenient.problem);
    expect([exact.matches("a (cup"), exact.matches("a cup")]).toEqual([true, false]);
  });

  it("does not stand in when it is given the runner's own types", () => {
    const exact = createExpressionCompiler(new ParameterTypeRegistry())({ kind: "cucumber", source: "a {drinkSize}" } as never);

    expect(exact.problem).toBeDefined();
    expect(exact.matches("a large")).toBe(false);
  });

  it("finds the registry a plan exposes, and nothing else", () => {
    const registry = new ParameterTypeRegistry();

    expect(registryFrom(registry)).toBe(registry);
    expect(registryFrom({ registry })).toBe(registry);
    expect(registryFrom(undefined)).toBeUndefined();
    expect(registryFrom({ registry: {} })).toBeUndefined();
    expect(isParameterRegistry(null)).toBe(false);
  });
});
