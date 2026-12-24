import { CucumberExpression, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { describe, expect, it, vi } from "vitest";
import { formatDiagnosticError, isDiagnosticError, type DiagnosticError } from "@autometa/errors";

import { createDefaultParameterTypes, defineParameterType } from "../parameter-types";
import { isParameterPatternError } from "../parameter-flags";

const registryWith = (...types: { name: string; pattern: RegExp | RegExp[] }[]) => {
  const registry = createDefaultParameterTypes()(new ParameterTypeRegistry());
  types.forEach((type) => defineParameterType(registry, type));
  return registry;
};

const valuesOf = (source: string, registry: ParameterTypeRegistry, text: string) =>
  new CucumberExpression(source, registry).match(text)?.map((argument) => argument.getValue(undefined));

const city = { name: "city", pattern: /\p{Lu}[\p{L} ]*/u };

describe("parameter type regexp flags", () => {
  it.each(["São Paulo", "Zürich", "Łódź"])("matches %s with a u pattern", (name) => {
    expect(valuesOf("I visit {city}", registryWith(city), `I visit ${name}`)).toEqual([name]);
  });

  it("matches a u pattern with capture groups, beside literal text that needs escaping", () => {
    const registry = registryWith({ name: "pair", pattern: /(\p{L}+)-(\p{L}+)/u });
    expect(valuesOf("cost: $ ^ . | {pair}", registry, "cost: $ ^ . | Zürich-Łódź")).toEqual([["Zürich", "Łódź"]]);
  });

  it("compiles a range of astral characters, which only the u flag can read", () => {
    const registry = registryWith({ name: "face", pattern: /[\u{1F600}-\u{1F64F}]/u });
    expect(valuesOf("I feel {face}", registry, "I feel \u{1F601}")).toEqual(["\u{1F601}"]);
  });

  it("keeps the built-in types working in an expression that needs u", () => {
    expect(valuesOf("{int} of {float} in {word} {string} {} {city}", registryWith(city), '2 of 1.5 in a-b "c d" é Zürich')).toEqual([
      2,
      1.5,
      "a-b",
      "c d",
      "é",
      "Zürich",
    ]);
  });

  it("keeps a pattern without u matching as before beside a u pattern", () => {
    const registry = registryWith(city, { name: "size", pattern: /small|large/ });
    expect(valuesOf("a {size} tour of {city}", registry, "a large tour of Zürich")).toEqual(["large", "Zürich"]);
  });

  it("leaves an expression without u types as it was", () => {
    // eslint-disable-next-line no-useless-escape -- needless without u, invalid with it
    const registry = registryWith({ name: "odd", pattern: /a\-b/ });
    expect(valuesOf("say {odd}", registry, "say a-b")).toEqual(["a-b"]);
  });

  it("names a type whose pattern is not valid under u", () => {
    // eslint-disable-next-line no-useless-escape -- needless without u, invalid with it
    const registry = registryWith(city, { name: "odd", pattern: /a\-b/ });
    expect(() => new CucumberExpression("{odd} in {city}", registry)).toThrow(/parameter type "odd".*not valid with the u flag/u);
  });

  it.each([/\p{L}+/, /\u{41}/])("refuses %s without u beside a u pattern, since its meaning would change", (pattern) => {
    const registry = registryWith(city, { name: "letters", pattern });
    expect(() => new CucumberExpression("{letters} in {city}", registry)).toThrow(/parameter type "letters".*add the u flag/u);
  });

  it.each([
    [/\p{L}/, /add the u flag/u],
    // eslint-disable-next-line no-useless-escape -- needless without u, invalid with it
    [/a\-b/, /not valid with the u flag/u],
  ])("checks the alternative %s without u of a type whose other alternative has it", (alternative, problem) => {
    const registry = registryWith({ name: "mixed", pattern: [alternative, /tea/u] });
    const compile = () => new CucumberExpression("a {mixed}", registry);

    expect(compile).toThrow(/parameter type "mixed"/u);
    expect(compile).toThrow(problem);
  });

  it("joins the alternatives of one type, with and without u, when both read the same under u", () => {
    const registry = registryWith({ name: "mixed", pattern: [/coffee/, /\p{Lu}\p{L}+/u] });
    expect(valuesOf("a {mixed}", registry, "a coffee")).toEqual(["coffee"]);
    expect(valuesOf("a {mixed}", registry, "a Łódź")).toEqual(["Łódź"]);
  });

  it.each(["i", "m", "g", "y"])("refuses the %s flag, naming the type and the flag", (flag) => {
    expect(() => registryWith({ name: "drink", pattern: new RegExp("tea", flag) })).toThrow(
      new RegExp(`parameter type "drink".*flag "${flag}"`, "u")
    );
  });

  it.each(["s", "v"])("ignores the %s flag, as 1.0.0 did, and warns once naming the type and the flag", (flag) => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const type = { name: `ignored-${flag}`, pattern: new RegExp("t.a", flag) };

    expect(valuesOf(`a {ignored-${flag}}`, registryWith(type), "a tea")).toEqual(["tea"]);
    expect(valuesOf(`a {ignored-${flag}}`, registryWith(type), "a t\u2028a")).toBeUndefined();
    expect(warn.mock.calls).toEqual([
      [
        expect.stringMatching(new RegExp(`^AM2541: parameter type "ignored-${flag}".*flag "${flag}".*ignored.*refused in 2\\.0`, "u")),
        { type: "AutometaParameterTypeWarning", code: "AM2541" },
      ],
    ]);
    warn.mockRestore();
  });

  it("refuses with a diagnostic: a code in the message, and its section in the reference", () => {
    let thrown: unknown;
    try {
      registryWith({ name: "drink", pattern: /tea/i });
    } catch (error) {
      thrown = error;
    }

    expect(isDiagnosticError(thrown)).toBe(true);
    expect(isParameterPatternError(thrown)).toBe(true);
    expect(formatDiagnosticError(thrown as DiagnosticError)).toEqual([
      expect.stringMatching(/^AM2542 error: parameter type "drink": the regexp \/tea\/i has the flag "i"/u),
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am2542",
    ]);
  });

  it("accepts the d flag, which changes nothing about what matches", () => {
    expect(valuesOf("a {drink}", registryWith({ name: "drink", pattern: /tea/d }), "a tea")).toEqual(["tea"]);
  });
});
