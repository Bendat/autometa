import { describe, expect, it, vi } from "vitest";

import {
  SuiteTreeError,
  defineFacet,
  defineMatcher,
  defineParameterType,
  defineEnv,
  defineStepPack,
  defineSuite,
  e,
  fixture,
  need,
  override,
  packageFixture,
  response,
  slot,
} from "../index";

describe("the suite tree through @autometa/autometa", () => {
  it("defineEnv and e declare a node's env, which a group refines through the parent", () => {
    const rootEnv = defineEnv({ CAFE_URL: e.url().default("https://cafe.example"), TILL_TOKEN: e.string().secret().optional() });
    const root = defineSuite({ env: rootEnv });
    const till = root.group("till", { env: (parent) => ({ TILL_TOKEN: parent.TILL_TOKEN.required() }) });
    expect(till.decl.env).toEqual({
      CAFE_URL: { required: false, secret: false, hasDefault: true },
      TILL_TOKEN: { required: true, secret: true, hasDefault: false },
    });
    expect(till.decl.own.env).toEqual(["TILL_TOKEN"]);
  });

  it("defineStepPack and need make a pack a node takes with use, and its slots are reached through the pack", () => {
    const stamps = defineStepPack("stamps", { requires: { world: need<{ log: (message: string) => void }>() }, state: { card: slot<number>() } }, ({ Given, state }) => {
      Given("a card", () => state.card.set(1));
    });
    const root = defineSuite({ use: [stamps] });
    expect(root.decl.own.packs).toEqual(["stamps"]);
    expect(Object.keys(stamps.state)).toEqual(["card"]);
  });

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

  it("defineFacet makes a facet a node takes, and a plain object is not one", () => {
    const till = defineFacet(({ ensure }) => ({ isClosed: (open: number) => ensure(open).toBe(-1) }));
    const root = defineSuite({ assertions: { facets: { till } } });
    expect(root.decl.own.facets).toEqual(["till"]);
    expect(() => defineSuite({ assertions: { facets: { till: { isClosed: () => undefined } } } } as never)).toThrow(/AM2502.*defineFacet/);
  });

  it("defineParameterType keeps the builder's form: (registry, definition), and .many", () => {
    const registry = { defineParameterType: vi.fn() };
    defineParameterType(registry as never, { name: "colour", pattern: /red|blue/, transform: (value: unknown) => value });
    expect(registry.defineParameterType).toHaveBeenCalledTimes(1);
    const defined = registry.defineParameterType.mock.calls[0]?.[0] as { name: string };
    expect(defined.name).toBe("colour");
    expect(typeof defineParameterType.many).toBe("function");
  });

  it("slot and response declare a node's state, and a value that is neither stops with the suite tree's own error", () => {
    const root = defineSuite({ state: { note: slot<string>(), order: response<number>("Place Order") } });
    expect(root.decl.own.state).toEqual({ note: { kind: "slot" }, order: { kind: "response", phrase: "Place Order" } });
    expect(() => defineSuite({ state: { count: {} } } as never)).toThrow(SuiteTreeError);
  });

  it("fixture, override and packageFixture declare a node's fixtures, with a scope", () => {
    const root = defineSuite({ fixtures: () => ({ clock: () => new Date(0), db: fixture(() => ({ open: true }), { scope: "worker" }) }) });
    const cafe = root.group("cafe", { fixtures: () => ({ db: override(() => ({ open: false })), pack: packageFixture(() => 1, { scope: "run" }) }) });
    expect(root.decl.own.fixtures.db).toMatchObject({ scope: "worker", override: false });
    expect(cafe.decl.own.fixtures.db).toMatchObject({ scope: "worker", override: true });
    expect(cafe.decl.own.fixtures.pack).toMatchObject({ scope: "run", space: "top" });
  });
});
