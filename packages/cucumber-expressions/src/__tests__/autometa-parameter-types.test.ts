import { describe, expect, it } from "vitest";
import { CucumberExpression, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";

import { autometaParameterTypes, booleanParameterType } from "../autometa-parameter-types";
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

describe("autometaParameterTypes preset", () => {
  it("contains the v0 parameter type names", () => {
    expect(autometaParameterTypes.map((definition) => definition.name)).toEqual([
      "boolean",
      "bool",
      "date",
      "ordinal",
      "text",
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
    for (const name of ["boolean", "bool", "date", "ordinal", "text"]) {
      expect(registry.lookupByTypeName(name), name).toBeUndefined();
    }
  });

  it("registers alongside the default parameter types without conflicts", () => {
    const registry = createRegistry();
    expect(registry.lookupByTypeName("int")).toBeDefined();
    expect(registry.lookupByTypeName("boolean")).toBeDefined();
    expect(values("I add {int} of {boolean}", "I add 3 of true")).toEqual([3, true]);
  });

  it("intentionally does not provide the v0 primitive, any and unknown types", () => {
    const registry = createRegistry();
    for (const name of ["primitive", "any", "unknown"]) {
      expect(registry.lookupByTypeName(name), name).toBeUndefined();
    }
    expect(() => values("value {primitive}", "value 1")).toThrow();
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
