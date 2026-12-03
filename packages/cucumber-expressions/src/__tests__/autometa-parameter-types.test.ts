import { describe, expect, it } from "vitest";
import {
  CucumberExpression,
  ParameterTypeRegistry,
  RegularExpression,
} from "@cucumber/cucumber-expressions";

import {
  autometaParameterTypes,
  booleanParameterType,
  primitiveParameterType,
} from "../autometa-parameter-types";
import {
  createDefaultParameterTypes,
  createParameterTypes,
} from "../parameter-types";
import type { ParameterTypeDefinitions } from "../parameter-types";

function createRegistry(): ParameterTypeRegistry {
  const registry = new ParameterTypeRegistry();
  createDefaultParameterTypes()(registry);
  createParameterTypes<unknown>().many(registry, ...autometaParameterTypes);
  return registry;
}

function values(expression: string, text: string): unknown[] | null {
  const registry = createRegistry();
  const match = new CucumberExpression(expression, registry).match(text);
  return match ? match.map((argument) => argument.getValue({})) : null;
}

function value(text: string, expression = "value {primitive}"): unknown {
  const result = values(expression, `value ${text}`);
  expect(result, `"${text}" should match ${expression}`).not.toBeNull();
  return result?.[0];
}

describe("autometaParameterTypes preset", () => {
  it("contains the v0 parameter type names", () => {
    expect(autometaParameterTypes.map((definition) => definition.name)).toEqual([
      "boolean",
      "bool",
      "primitive",
      "date",
      "ordinal",
      "text",
      "any",
      "unknown",
    ]);
  });

  it("is assignable to the definitions accepted by the runner builder for any world", () => {
    interface World {
      readonly user: string;
    }
    const definitions: ParameterTypeDefinitions<World> = autometaParameterTypes;
    expect(definitions).toBe(autometaParameterTypes);
  });

  it("is opt-in: the default registry does not know these types", () => {
    const registry = new ParameterTypeRegistry();
    createDefaultParameterTypes()(registry);
    for (const name of ["boolean", "bool", "primitive", "date", "ordinal", "text", "any", "unknown"]) {
      expect(registry.lookupByTypeName(name), name).toBeUndefined();
    }
  });

  it("registers alongside the default parameter types without conflicts", () => {
    const registry = createRegistry();
    expect(registry.lookupByTypeName("int")).toBeDefined();
    expect(registry.lookupByTypeName("primitive")).toBeDefined();
    expect(values("I add {int} of {primitive}", "I add 3 of true")).toEqual([3, true]);
  });

  it("does not use capturing groups, so each parameter yields a single raw value", () => {
    for (const definition of autometaParameterTypes) {
      const patterns = Array.isArray(definition.pattern) ? definition.pattern : [definition.pattern];
      for (const pattern of patterns as RegExp[]) {
        const groups = new RegExp(`${pattern.source}|`).exec("")?.length ?? 0;
        expect(groups, `${definition.name}: ${pattern.source}`).toBe(1);
      }
    }
  });

  it("does not change the default registry's behaviour for standard types", () => {
    const plain = new ParameterTypeRegistry();
    createDefaultParameterTypes()(plain);
    const match = new CucumberExpression("I have {int} and {string}", plain).match("I have 4 and \"x\"");
    expect(match?.map((argument) => argument.getValue({}))).toEqual([4, "x"]);
  });
});

describe("{boolean} and {bool}", () => {
  it.each([
    ["true", true],
    ["false", false],
  ])("%s -> %s", (text, expected) => {
    expect(values("flag is {boolean}", `flag is ${text}`)).toEqual([expected]);
    expect(values("flag is {bool}", `flag is ${text}`)).toEqual([expected]);
  });

  it("does not match other words", () => {
    expect(values("flag is {boolean}", "flag is yes")).toBeNull();
    expect(booleanParameterType.name).toBe("boolean");
  });
});

describe("{primitive}", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["missing", undefined],
    ["true", true],
    ["false", false],
    ["enabled", true],
    ["disabled", false],
    ["active", true],
    ["inactive", false],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["empty", "empty"],
  ])("keyword %s", (text, expected) => {
    expect(value(text)).toBe(expected);
  });

  it("parses NaN", () => {
    expect(value("NaN")).toBeNaN();
  });

  it.each([
    ["12", 12],
    ["-12", -12],
    ["1.5", 1.5],
    [".5", 0.5],
    ["-0.25", -0.25],
    ["1,000", 1000],
    ["1,000.50", 1000.5],
    ["1,234,567", 1234567],
    ["1.000,50", 1000.5],
    ["1,5", 1.5],
  ])("number %s", (text, expected) => {
    expect(value(text)).toBe(expected);
  });

  it("parses ISO date-times and short dates into Dates", () => {
    const iso = value("2023-04-05T06:07:08.123Z");
    expect(iso).toBeInstanceOf(Date);
    expect((iso as Date).toISOString()).toBe("2023-04-05T06:07:08.123Z");

    const noMillis = value("2023-04-05T06:07:08+02:00");
    expect((noMillis as Date).toISOString()).toBe("2023-04-05T04:07:08.000Z");

    const short = value("2023-04-05");
    expect(short).toBeInstanceOf(Date);
    expect((short as Date).toISOString()).toBe("2023-04-05T00:00:00.000Z");
  });

  it("keeps quoted values as strings without the quotes", () => {
    expect(value('"hello world"')).toBe("hello world");
    expect(value("'hello'")).toBe("hello");
    expect(value('"123"')).toBe("123");
    expect(value('"true"')).toBe("true");
    expect(value('"2023-04-05"')).toBe("2023-04-05");
    expect(value('""')).toBe("");
  });

  it("does not match arbitrary unquoted words", () => {
    expect(values("value {primitive}", "value banana")).toBeNull();
  });

  it("works in the middle of an expression and with several primitives", () => {
    expect(values("{primitive} plus {primitive} is {primitive}", "1 plus 2 is 3")).toEqual([1, 2, 3]);
    expect(values("set {primitive} to {primitive}", 'set "name" to null')).toEqual(["name", null]);
  });

  it("matches in regular expressions through the registry", () => {
    const registry = createRegistry();
    const expression = new RegularExpression(/^price is (.*)$/, registry);
    expect(expression.match("price is 3")?.[0]?.getValue({})).toBe("3");
    expect(primitiveParameterType.pattern).toBeInstanceOf(Array);
  });
});

describe("{date}", () => {
  it("parses ISO date-times and short dates", () => {
    const [iso] = values("on {date}", "on 2023-04-05T06:07:08Z") ?? [];
    expect(iso).toBeInstanceOf(Date);
    expect((iso as Date).toISOString()).toBe("2023-04-05T06:07:08.000Z");

    const [short] = values("on {date}", "on 2023-04-05") ?? [];
    expect((short as Date).toISOString()).toBe("2023-04-05T00:00:00.000Z");
  });

  it("does not match other text", () => {
    expect(values("on {date}", "on tomorrow")).toBeNull();
    expect(values("on {date}", "on 05/04/2023")).toBeNull();
  });
});

describe("{ordinal}", () => {
  it.each([
    ["1st", 1],
    ["2nd", 2],
    ["3rd", 3],
    ["4th", 4],
    ["21st", 21],
    ["110th", 110],
  ])("%s -> %s", (text, expected) => {
    expect(values("the {ordinal} item", `the ${text} item`)).toEqual([expected]);
  });

  it("does not match plain numbers", () => {
    expect(values("the {ordinal} item", "the 4 item")).toBeNull();
  });
});

describe("{text}", () => {
  it("strips double and single quotes", () => {
    expect(values("say {text}", 'say "hello there"')).toEqual(["hello there"]);
    expect(values("say {text}", "say 'hello there'")).toEqual(["hello there"]);
  });

  it("keeps escape sequences untouched, as v0 did", () => {
    expect(values("say {text}", 'say "a \\" b"')).toEqual(['a \\" b']);
  });

  it("requires quotes", () => {
    expect(values("say {text}", "say hello")).toBeNull();
  });
});

describe("{any} and {unknown}", () => {
  it("capture the raw text", () => {
    expect(values("note: {any}", "note: some free text 123")).toEqual(["some free text 123"]);
    expect(values("note: {unknown}", "note: ???")).toEqual(["???"]);
  });

  it("can be used as a trailing wildcard", () => {
    expect(values("user {word} said {any}", "user bob said hello, world!")).toEqual(["bob", "hello, world!"]);
  });
});
