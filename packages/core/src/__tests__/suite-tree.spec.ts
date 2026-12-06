import { describe, expect, it, vi } from "vitest";

import { SuiteTreeError, defineMatcher, defineParameterType, defineSuite } from "../index";

describe("the suite tree through @autometa/core", () => {
  it("defineSuite makes a root node that hangs groups and modules off it", () => {
    const root = defineSuite();
    const module = root.group("cafe").module("orders");
    expect(module.path).toBe("cafe/orders");
    expect(module.kind).toBe("module");
  });

  it("defineMatcher and a tree-shaped defineParameterType make values a node takes", () => {
    const toBeSmall = defineMatcher({ check: (actual: number) => ({ pass: actual < 10 }) });
    const size = defineParameterType({ name: "size", regexp: /S|M|L/, transformer: (text) => text });
    const root = defineSuite({ parameterTypes: [size], assertions: { matchers: { toBeSmall } } });
    expect(root.decl.own.parameterTypes).toEqual(["size"]);
    expect(root.decl.own.matchers).toEqual(["toBeSmall"]);
  });

  it("defineParameterType keeps the builder's form: (registry, definition), and .many", () => {
    const registry = { defineParameterType: vi.fn() };
    defineParameterType(registry as never, { name: "colour", pattern: /red|blue/, transform: (value: unknown) => value });
    expect(registry.defineParameterType).toHaveBeenCalledTimes(1);
    const defined = registry.defineParameterType.mock.calls[0]?.[0] as { name: string };
    expect(defined.name).toBe("colour");
    expect(typeof defineParameterType.many).toBe("function");
  });

  it("a slot a later slice builds stops with the suite tree's own error", () => {
    expect(() => defineSuite({ state: { count: {} } } as never)).toThrow(SuiteTreeError);
  });
});
