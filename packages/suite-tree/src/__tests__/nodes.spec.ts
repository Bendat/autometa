import { beforeEach, describe, expect, it } from "vitest";

import type { MatcherDef, ParameterType } from "../types";
import {
  isTreeParameterTypeDefinition,
  SuiteTreeError,
  defineFacet,
  defineMatcher,
  defineParameterType,
  defineSuite,
  getRegistry,
  isSuiteNode,
  readNode,
  resetRegistry,
} from "../index";

const statusCode = defineParameterType({ name: "statusCode", regexp: /\d{3}/, transformer: (text) => Number(text) });
const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const search = defineFacet(() => ({ results: (text: string) => [text] }));

function failure(run: () => unknown): SuiteTreeError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the call to throw");
}

beforeEach(() => resetRegistry());

describe("defineSuite, group and module", () => {
  it("make three kinds of node with a path, a name and a declaration", () => {
    const root = defineSuite();
    const shop = root.group("shop");
    const checkout = shop.module("checkout");
    expect([root.kind, shop.kind, checkout.kind]).toEqual(["root", "group", "module"]);
    expect([root.path, shop.path, checkout.path]).toEqual(["root", "shop", "shop/checkout"]);
    expect([root.name, shop.name, checkout.name]).toEqual(["root", "shop", "checkout"]);
    expect(checkout.decl.parent).toBe("shop");
    expect(shop.decl.parent).toBe("root");
    expect(root.decl.parent).toBeUndefined();
  });

  it("are frozen, and a node holds nothing but its API", () => {
    const root = defineSuite();
    expect(Object.isFrozen(root)).toBe(true);
    expect(Object.isFrozen(root.decl)).toBe(true);
    expect(Object.isFrozen(root.decl.own)).toBe(true);
    expect(() => {
      (root as { name: string }).name = "other";
    }).toThrow(TypeError);
    expect(Object.keys(root)).toContain("group");
    expect(Object.keys(root)).not.toContain("module");
    expect("group" in root.group("a")).toBe(false);
    expect("module" in root.group("a").module("b")).toBe(true);
    expect("group" in root.group("a").module("b")).toBe(false);
  });

  it("let a module declare a submodule, to any depth, with its path, name and parent", () => {
    const root = defineSuite();
    const billing = root.group("shop").module("billing");
    const refunds = billing.module("refunds");
    const partial = refunds.module("partial");
    expect(refunds.kind).toBe("module");
    expect([refunds.name, refunds.path]).toEqual(["refunds", "shop/billing/refunds"]);
    expect([partial.name, partial.path]).toEqual(["partial", "shop/billing/refunds/partial"]);
    expect(refunds.decl.parent).toBe("shop/billing");
    expect(partial.decl.parent).toBe("shop/billing/refunds");
    expect(readNode(partial)?.parent?.path).toBe("shop/billing/refunds");
    expect(getRegistry().nodes.get("shop/billing/refunds")).toBe(readNode(refunds));
  });

  it("can be read by a collector, also from another copy of the package", () => {
    const root = defineSuite();
    const meta = readNode(root.group("shop"));
    expect(meta?.path).toBe("shop");
    expect(meta?.parent?.path).toBe("root");
    expect(isSuiteNode(root)).toBe(true);
    expect(isSuiteNode({ kind: "root" })).toBe(false);
    expect(readNode(undefined)).toBeUndefined();
    expect(getRegistry().nodes.get("shop")).toBe(meta);
  });

  it("refuse a name that cannot be a part of a path (AM2502)", () => {
    const root = defineSuite();
    expect(failure(() => root.group("")).code).toBe("AM2502");
    expect(failure(() => root.group("a/b")).message).toContain("slash");
    expect(failure(() => root.group("root")).message).toContain("root");
    expect(failure(() => root.group(" shop")).code).toBe("AM2502");
    expect(failure(() => root.group("shop").module("")).code).toBe("AM2502");
  });

  it("refuse a declaration that is not one (AM2502)", () => {
    expect(failure(() => defineSuite("nope" as never)).code).toBe("AM2502");
    expect(failure(() => defineSuite({ hooks: {} } as never)).message).toMatch(/Unknown slot "hooks".*Before, After/);
    expect(failure(() => defineSuite({ parameterTypes: [{ kind: "tableType", name: "x" }] } as never)).code).toBe("AM2502");
    expect(failure(() => defineSuite({ parameterTypes: "x" } as never)).code).toBe("AM2502");
    expect(failure(() => defineSuite({ assertions: { matchers: { bad: {} } } } as never)).message).toContain("defineMatcher");
    expect(failure(() => defineSuite({ assertions: { mode: "loud" } } as never)).message).toContain('"hard" or "soft"');
    expect(failure(() => defineSuite({ assertions: { other: 1 } } as never)).message).toContain("Unknown key");
  });
});

describe("parameter types, table types, doc-string types and matchers", () => {
  it("defineParameterType makes a frozen value that keeps its pattern and transformer", () => {
    expect(statusCode.kind).toBe("parameterType");
    expect(statusCode.regexp).toHaveLength(1);
    expect(statusCode.transformer("404")).toBe(404);
    expect(Object.isFrozen(statusCode)).toBe(true);
    expect(defineParameterType({ name: "size", regexp: [/S/, /M/], transformer: (s) => s }).regexp).toHaveLength(2);
  });

  it("defineParameterType refuses what Cucumber Expressions cannot use (AM2502)", () => {
    expect(failure(() => defineParameterType({ name: "", regexp: /x/, transformer: (s) => s })).code).toBe("AM2502");
    expect(failure(() => defineParameterType({ name: "a{b}", regexp: /x/, transformer: (s) => s })).message).toContain('"{"');
    expect(failure(() => defineParameterType({ name: "a", regexp: "x" as never, transformer: (s) => s })).message).toContain("RegExp");
    expect(failure(() => defineParameterType({ name: "a", regexp: [], transformer: (s) => s })).code).toBe("AM2502");
    expect(failure(() => defineParameterType({ name: "a", regexp: /x/, transformer: 1 as never })).message).toContain("function");
  });

  it("tells a tree-shaped parameter type definition from the builder's by its keys", () => {
    expect(isTreeParameterTypeDefinition({ name: "n", regexp: /x/, transformer: () => 1 })).toBe(true);
    expect(isTreeParameterTypeDefinition({ name: "n", pattern: /x/, transform: () => 1 })).toBe(false);
    expect(isTreeParameterTypeDefinition(null)).toBe(false);
    expect(isTreeParameterTypeDefinition({ regexp: /x/, transformer: () => 1 })).toBe(false);
  });

  it("defineMatcher needs a check", () => {
    expect(toBeEven.kind).toBe("matcher");
    expect(failure(() => defineMatcher({} as never)).code).toBe("AM2502");
  });

  it("a node lists what it declares, by name, in its decl", () => {
    const root = defineSuite({
      parameterTypes: [statusCode],
      tableTypes: [{ kind: "tableType", name: "orderLine" }],
      docStringTypes: [{ kind: "docStringType", name: "note" }],
      assertions: { matchers: { toBeEven }, facets: { search }, mode: "soft" },
    });
    expect(root.decl.own).toMatchObject({
      parameterTypes: ["statusCode"],
      tableTypes: ["orderLine"],
      docStringTypes: ["note"],
      matchers: ["toBeEven"],
      facets: ["search"],
      assertionMode: "soft",
      env: [],
      packs: [],
    });
  });

  it("keeps its own copy of the lists and records it was given", () => {
    const later = defineParameterType({ name: "later", regexp: /x/, transformer: (s) => s });
    const types: ParameterType[] = [statusCode];
    const matchers: Record<string, MatcherDef> = { toBeEven };
    const root = defineSuite({ parameterTypes: types, assertions: { matchers } } as never);
    types.push(later);
    matchers["toBeOdd"] = toBeEven;
    expect(readNode(root)?.own.parameterTypes).toEqual([statusCode]);
    expect(Object.isFrozen(readNode(root)?.own.parameterTypes)).toBe(true);
    expect(Object.keys(readNode(root)?.own.matchers ?? {})).toEqual(["toBeEven"]);
    expect(() => root.group("a", { parameterTypes: [later] } as never)).not.toThrow();
    expect(() => root.group("b", { assertions: { matchers: { toBeOdd: toBeEven } } } as never)).not.toThrow();
  });

  it("a child inherits the assertion mode and may set its own", () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    expect(root.group("a").decl.own.assertionMode).toBe("soft");
    expect(root.group("b", { assertions: { mode: "hard" } }).decl.own.assertionMode).toBe("hard");
    expect(defineSuite().decl.own.assertionMode).toBe("hard");
  });

  it("names are unique down a branch, and free across siblings (AM2502)", () => {
    const root = defineSuite({ parameterTypes: [statusCode], assertions: { matchers: { toBeEven }, facets: { search } } });
    const again = defineParameterType({ name: "statusCode", regexp: /\d{3}/, transformer: (s) => s });
    expect(failure(() => root.group("a", { parameterTypes: [again] } as never)).message).toContain("already registered");
    expect(failure(() => root.group("a", { parameterTypes: [again, again] } as never)).code).toBe("AM2502");
    expect(failure(() => root.group("a", { assertions: { matchers: { toBeEven } } } as never)).message).toContain("inherited");
    expect(failure(() => root.group("a", { assertions: { facets: { search } } } as never)).message).toContain("inherited");
    const mine = defineParameterType({ name: "mine", regexp: /x/, transformer: (s) => s });
    expect(() => root.group("a", { parameterTypes: [mine] })).not.toThrow();
    expect(() => root.group("b", { parameterTypes: [mine] })).not.toThrow();
    expect(failure(() => root.group("c", { tableTypes: [{ kind: "tableType", name: "t" }] }).module("m", { tableTypes: [{ kind: "tableType", name: "t" }] } as never)).message).toContain('"t"');
  });
});

describe("step and hook registration", () => {
  it("records a step with its node, keyword, expression and handler", () => {
    const root = defineSuite({ parameterTypes: [statusCode] });
    const module = root.group("shop").module("checkout");
    const handler = () => undefined;
    module.Given("a cart", handler);
    module.When("it is paid", { timeout: 1000 }, handler);
    module.Then("it replies {statusCode}", handler);
    const [given, when, then] = getRegistry().registrations;
    expect(given).toMatchObject({ kind: "step", node: "shop/checkout", keyword: "Given", expression: "a cart", options: {} });
    expect(given && given.kind === "step" && given.handler).toBe(handler);
    expect(when).toMatchObject({ keyword: "When", options: { timeout: 1000 } });
    expect(then).toMatchObject({ keyword: "Then", expression: "it replies {statusCode}" });
    expect(given?.source?.file).toEqual(expect.any(String));
  });

  it("refuse a step with tags, with the invalid-declaration code and the message that says where tags go (D-98)", () => {
    const node = defineSuite().group("shop");
    const error = failure(() => (node as unknown as { Given(e: string, o: object, h: () => void): void }).Given("a slow cup", { tags: "@slow" }, () => undefined));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('Given("a slow cup") on "shop": Steps don\'t take tags. Put the step on the group or module it belongs to, or use a hook with `tags`.');
    expect(getRegistry().registrations).toHaveLength(0);
  });

  it("still take a hook's tags", () => {
    const node = defineSuite().group("shop");
    node.Before({ tags: "@slow" }, () => undefined);
    expect(getRegistry().registrations).toHaveLength(1);
  });

  it("binds by destructuring, the way a step file does", () => {
    const { Given, Then } = defineSuite().group("shop");
    Given("a till", () => undefined);
    Then("it opens", () => undefined);
    expect(getRegistry().registrations.map((r) => (r.kind === "step" ? r.node : ""))).toEqual(["shop", "shop"]);
  });

  it("records every hook, with its options", () => {
    const node = defineSuite().group("shop");
    const hooks = ["Before", "After", "BeforeStep", "AfterStep", "BeforeAll", "AfterAll", "BeforeFeature", "AfterFeature", "BeforeRun", "AfterRun"] as const;
    for (const hook of hooks) {
      node[hook](() => undefined);
    }
    node.Before({ tags: "@slow", order: 5 }, () => undefined);
    const recorded = getRegistry().registrations;
    expect(recorded.map((r) => (r.kind === "hook" ? r.hook : ""))).toEqual([...hooks, "Before"]);
    expect(recorded.at(-1)).toMatchObject({ kind: "hook", node: "shop", options: { tags: "@slow", order: 5 } });
  });

  it("keeps one registration per call, also for closures made at one place in a loop", () => {
    const node = defineSuite().group("shop");
    const seen: string[] = [];
    for (const till of ["one", "two", "three"]) {
      node.Given("a till", () => seen.push(till));
      node.Before(() => seen.push(till));
    }
    const recorded = getRegistry().registrations;
    expect(recorded).toHaveLength(6);
    for (const registration of recorded) {
      registration.handler();
    }
    expect(seen).toEqual(["one", "one", "two", "two", "three", "three"]);
  });

  it("refuses text, options or a handler that cannot work (AM2502)", () => {
    const node = defineSuite().group("shop");
    expect(failure(() => node.Given("" as never, (() => undefined) as never)).message).toContain("step text");
    expect(failure(() => node.Given(7 as never, (() => undefined) as never)).code).toBe("AM2502");
    expect(failure(() => node.Given("a till", "x" as never)).message).toContain("options go between");
    expect(failure(() => node.Given("a till", {} as never)).message).toContain("handler function");
    expect(failure(() => node.Before(5 as never)).message).toContain("options go before");
    expect(failure(() => node.After({} as never)).message).toContain("handler function");
    expect(getRegistry().registrations).toHaveLength(0);
  });

  it("current() says it needs a running step", () => {
    expect(failure(() => defineSuite().group("shop").current()).message).toContain("outside a running step");
  });

  it("resetRegistry forgets nodes and registrations", () => {
    defineSuite().group("shop").Given("a till", () => undefined);
    resetRegistry();
    expect(getRegistry().nodes.size).toBe(0);
    expect(getRegistry().registrations).toHaveLength(0);
  });
});

describe("one root per project (AM2533)", () => {
  it("refuses a second defineSuite() from another file, naming both call sites, as a load error (exit code 3)", () => {
    defineSuite({});
    const first = getRegistry().nodes.get("root");
    if (first === undefined) throw new Error("the first root was not registered");
    const here = first.source?.file;
    // The root another file declared: this test pretends it came from a sibling project's suite file.
    getRegistry().nodes.set("root", { ...first, source: { file: "/projects/sibling/suite.ts", line: 4 } } as never);

    const error = failure(() => defineSuite({}));
    expect(error.code).toBe("AM2533");
    expect(error.exitCode).toBe(3);
    expect(error.message).toContain("/projects/sibling/suite.ts:4");
    expect(here).toEqual(expect.any(String));
    // The message writes the file with forward slashes; the call site keeps the platform's own.
    expect(error.message).toContain((here as string).replace(/\\/gu, "/"));
    expect(error.message).toContain("A project has one root");
    expect(error.message).toContain("loads in its own process");
    expect(error.message).toContain("resets the registry");
    // The root that was there stays: nothing was replaced.
    expect(getRegistry().nodes.get("root")?.source?.file).toBe("/projects/sibling/suite.ts");
  });

  it("writes a Windows call site with forward slashes in the message", () => {
    defineSuite({});
    const first = getRegistry().nodes.get("root");
    if (first === undefined) throw new Error("the first root was not registered");
    getRegistry().nodes.set("root", { ...first, source: { file: "C:\\projects\\sibling\\suite.ts", line: 4 } } as never);

    const error = failure(() => defineSuite({}));
    expect(error.code).toBe("AM2533");
    expect(error.message).toContain("C:/projects/sibling/suite.ts:4");
    expect(error.message).not.toContain("\\");
  });

  it("replaces the root when the same file is evaluated again (a re-import, a watch reload), without an error", () => {
    // Called from the test body itself, as a file's top level calls it: the call site is the same both times.
    defineSuite({});
    const before = getRegistry().nodes.get("root");
    defineSuite({});
    const after = getRegistry().nodes.get("root");
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
    expect(after?.source?.file).toBe(before?.source?.file);
  });
});

