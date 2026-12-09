import { AsyncResource } from "node:async_hooks";

import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, readNode, resetRegistry, response, slot } from "../index";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/**
 * State slots (E2, D-24): declared in a node, read and written with property syntax in a step or a hook, found
 * again through the node's own handles, and empty at the start of every scenario.
 */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

interface Built {
  readonly environment: Record<string, unknown>;
  readonly steps: readonly { readonly handler: (...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
}

/** The environment of a feature on `node`, from every registration made so far. */
const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};

/** The end of a scenario, as the runner calls it: the cleanups the steps registered run in the hook the executor added. */
const endScenario = async (built: Built, world: unknown): Promise<void> => {
  const plan = (built.environment["getPlan"] as () => { hooksById: Map<string, { type: string; options: { order?: number }; handler: (context: unknown) => unknown }> })();
  const hook = [...plan.hooksById.values()].find((entry) => entry.type === "afterScenario" && entry.options.order === Number.MIN_SAFE_INTEGER);
  await hook?.handler({ world });
};

const failure = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

const failureOf = async (run: () => unknown): Promise<SuiteTreeError> => {
  try {
    await run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

beforeEach(() => {
  resetRegistry();
});

describe("slot and response", () => {
  it("make frozen markers: a slot is a kind, a response is a kind and a phrase", () => {
    expect(slot<string>()).toEqual({ kind: "slot" });
    expect(response<number>("Place Order")).toEqual({ kind: "response", phrase: "Place Order" });
    expect(Object.isFrozen(slot())).toBe(true);
    expect(Object.isFrozen(response("Place Order"))).toBe(true);
  });

  it("response needs a phrase (AM2502)", () => {
    expect(failure(() => response("")).code).toBe("AM2502");
    expect(failure(() => response("  ")).code).toBe("AM2502");
    expect(failure(() => response(undefined as never)).message).toContain("phrase");
  });
});

describe("the state slot of a declaration", () => {
  it("is recorded as kind and phrase, on the node and in its decl", () => {
    const root = defineSuite({ state: { order: response<string>("Place Order"), note: slot<string>() } });
    const meta = readNode(root) as NodeMeta;
    expect(meta.own.state).toEqual({ order: { kind: "response", phrase: "Place Order" }, note: { kind: "slot" } });
    expect(root.decl.own.state).toEqual({ order: { kind: "response", phrase: "Place Order" }, note: { kind: "slot" } });
    expect(Object.isFrozen(meta.own.state)).toBe(true);
  });

  it("refuses an entry that is not a slot (AM2502)", () => {
    const error = failure(() => defineSuite({ state: { order: "text" } } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain("state.order is not a slot");
    expect(failure(() => defineSuite({ state: [] } as never)).code).toBe("AM2502");
  });

  it('reserves "has" (AM2508)', () => {
    const error = failure(() => defineSuite({ state: { has: slot<boolean>() } } as never));
    expect(error.code).toBe("AM2508");
    expect(error.message).toContain('"has" is reserved');
    expect(failure(() => defineSuite({}).group("cafe", { state: { has: slot<boolean>() } } as never)).code).toBe("AM2508");
  });

  it("lets a descendant declare the same kind of slot again, and names one slot", () => {
    const root = defineSuite({ state: { order: slot<string>(), placed: response<string>("Place Order") } });
    const cafe = root.group("cafe", { state: { order: slot<string>(), placed: response<string>("Place Order") } });
    expect(() => cafe.module("orders", { state: { order: slot<string>() } })).not.toThrow();
  });

  it("refuses another kind or another phrase (AM2509), and names both nodes", () => {
    const root = defineSuite({ state: { order: slot<string>(), placed: response<string>("Place Order") } });
    const kind = failure(() => root.group("cafe", { state: { order: response<string>("Place Order") } } as never));
    expect(kind.code).toBe("AM2509");
    expect(kind.message).toContain('"order" on "cafe" is inherited from "root" as slot(), and redeclared as response("Place Order")');
    const phrase = failure(() => root.group("bar", { state: { placed: response<string>("Order a Drink") } } as never));
    expect(phrase.code).toBe("AM2509");
    expect(phrase.message).toContain('response("Place Order"), and redeclared as response("Order a Drink")');
  });

  it("lets siblings use a name for different slots", () => {
    const root = defineSuite({});
    expect(() => root.group("one", { state: { shared: slot<string>() } })).not.toThrow();
    expect(() => root.group("two", { state: { shared: response<number>("Count") } })).not.toThrow();
  });

  it("refuses two response slots in one node chain sharing a phrase (AM2529)", () => {
    const sameNode = failure(() =>
      defineSuite({ state: { first: response<string>("Place Order"), second: response<string>("Place Order") } })
    );
    expect(sameNode.code).toBe("AM2529");
    expect(sameNode.message).toContain("Place Order");

    const root = defineSuite({ state: { first: response<string>("Place Order") } });
    const childDiffName = failure(() =>
      root.group("cafe", { state: { second: response<string>("Place Order") } })
    );
    expect(childDiffName.code).toBe("AM2529");
    expect(childDiffName.message).toContain("Place Order");

    // Same slot name + same phrase redeclaration on a descendant still succeeds (D-77, D-82).
    expect(() => root.group("ok", { state: { first: response<string>("Place Order") } })).not.toThrow();
  });
});

describe("a cleanup that a step registered", () => {
  it("reads the state of its scenario, through world.state and through the node's own handle", async () => {
    const root = defineSuite({ state: { connection: slot<string>() } });
    const cafe = root.group("cafe", { state: { table: slot<number>() } });
    const log: unknown[] = [];
    cafe.Given("a table is laid", ({ state, cleanup }: any) => {
      state.connection = "open";
      state.table = 4;
      cleanup.add("through world", () => log.push(state.connection));
      cleanup.add("through the handle", () => log.push([root.state.connection.get(), cafe.state.table.get()]));
    });
    const built = build(cafe);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    expect(log).toEqual([]);
    await endScenario(built, scenario);
    // Last registered first.
    expect(log).toEqual([["open", 4], "open"]);
  });

  it("is refused a handle of a node below it, as a step of the node is (AM2510)", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", { state: { table: slot<number>() } });
    const seen: unknown[] = [];
    root.Given("a cleanup", ({ cleanup }: any) => {
      cleanup.add("wrong node", () => {
        try {
          cafe.state.table.get();
        } catch (error) {
          seen.push((error as SuiteTreeError).code);
        }
      });
    });
    const built = build(root);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    await endScenario(built, scenario);
    expect(seen).toEqual(["AM2510"]);
  });
});

describe("world.state in a step and a hook", () => {
  it("reads what was written, with property syntax", async () => {
    const root = defineSuite({ state: { order: slot<{ id: number }>() } });
    let seen: unknown;
    root.Given("an order", ({ state }: any) => {
      state.order = { id: 7 };
    });
    root.Then("the order is kept", ({ state }: any) => {
      seen = state.order;
    });
    const { steps } = build(root);
    const raw = {};
    await steps[0]?.handler(raw);
    await steps[1]?.handler(raw);
    expect(seen).toEqual({ id: 7 });
  });

  it("is empty in each scenario: a new world has nothing from the last one", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    const seen: boolean[] = [];
    root.Given("an order", ({ state }: any) => {
      seen.push(state.has("order"));
      state.order = 1;
    });
    const { steps } = build(root);
    await steps[0]?.handler({});
    await steps[0]?.handler({});
    const same = {};
    await steps[0]?.handler(same);
    await steps[0]?.handler(same);
    expect(seen).toEqual([false, false, false, true]);
  });

  it("has() asks whether a slot was set, and a value of undefined counts as set", async () => {
    const root = defineSuite({ state: { note: slot<string | undefined>() } });
    const log: boolean[] = [];
    root.Given("a note", ({ state }: any) => {
      log.push(state.has("note"));
      state.note = undefined;
      log.push(state.has("note"));
      expect(state.note).toBeUndefined();
    });
    await build(root).steps[0]?.handler({});
    expect(log).toEqual([false, true]);
  });

  it("reading an unset slot is AM2507: the slot, its phrase and its node, and the step that assigns it", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", { state: { placed: response<string>("Place Order") } });
    cafe.When("I place an order", ({ state }: any) => {
      state.placed = "done";
    });
    cafe.Then("the order was placed", ({ state }: any) => state.placed);
    const { steps } = build(cafe);
    const error = await failureOf(() => steps[1]?.handler({}));
    expect(error.code).toBe("AM2507");
    expect(error.message).toContain('State slot "placed" ("Place Order") of "cafe" was read before anything set it in this scenario.');
    expect(error.message).toContain('Assigned by: "I place an order"');
    expect(error.message).toContain('check state.has("placed") first');
  });

  it("finds assignments written as .set(...) and leaves out look-alikes", async () => {
    const root = defineSuite({ state: { order: slot<number>(), orderId: slot<number>() } });
    root.When("I use the handle", () => {
      root.state.order.set(1);
    });
    root.When("I compare", ({ state }: any) => state.order === 1);
    root.When("I write the other one", ({ state }: any) => {
      state.orderId = 2;
    });
    root.Then("it is there", ({ state }: any) => state.order);
    const { steps } = build(root);
    const message = (await failureOf(() => steps[3]?.handler({}))).message;
    expect(message).toContain('Assigned by: "I use the handle"');
    expect(message).not.toContain("I compare");
    expect(message).not.toContain("I write the other one");
  });

  it("names the hook that assigns it", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.Before(({ state }: any) => {
      state.order = 1;
    });
    root.Then("it is there", ({ state }: any) => state.order);
    const built = build(root);
    const error = await failureOf(() => built.steps[0]?.handler({}));
    expect(error.message).toContain('Assigned by: the Before hook of "root"');
  });

  it("a Before hook and the steps share the scenario's slots", async () => {
    const root = defineSuite({ state: { tab: slot<string>() } });
    let seen: unknown;
    root.Before(({ state }: any) => {
      state.tab = "open";
    });
    root.Then("the tab is open", ({ state }: any) => {
      seen = state.tab;
    });
    const built = build(root);
    const raw = {};
    await built.hooks[0]?.handler({ world: raw });
    await built.steps[0]?.handler(raw);
    expect(seen).toBe("open");
  });

  it("a module sees the slots of its ancestors, and a redeclared slot is one value", async () => {
    const root = defineSuite({ state: { shared: slot<string>() } });
    const cafe = root.group("cafe", { state: { shared: slot<string>(), own: slot<number>() } });
    const orders = cafe.module("orders", { state: { deep: slot<boolean>() } });
    root.Given("the root sets it", ({ state }: any) => {
      state.shared = "from the root";
    });
    orders.Then("the module reads everything", ({ state }: any) => {
      expect(state.shared).toBe("from the root");
      state.own = 3;
      state.deep = true;
      expect([state.own, state.deep, state.has("shared"), state.has("deep")]).toEqual([3, true, true, true]);
    });
    const { steps } = build(orders);
    const raw = {};
    await steps[0]?.handler(raw);
    await steps[1]?.handler(raw);
  });

  it("a group's world does not have the slots of a module below it", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", {});
    cafe.module("orders", { state: { deep: slot<boolean>() } });
    cafe.Given("a group step", ({ state }: any) => {
      expect(state.deep).toBeUndefined();
      expect(() => state.has("deep")).toThrow(/no state slot of that name/u);
    });
    await build(cafe).steps[0]?.handler({});
  });

  it("has() on a name that is not a slot is AM2502 and lists the slots", async () => {
    const root = defineSuite({ state: { order: slot<number>(), note: slot<string>() } });
    root.Given("a typo", ({ state }: any) => state.has("ordr"));
    const error = await failureOf(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('"ordr"');
    expect(error.message).toContain("order, note");
  });

  it("writing a name that is not a slot fails and adds nothing", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.Given("a typo", ({ state }: any) => {
      state.ordr = 1;
    });
    const error = await failureOf(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(TypeError);
  });

  it("is not enumerable: a slot that throws on read does not break a spread or a print", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    let keys: string[] = ["unset"];
    root.Given("a look", ({ state }: any) => {
      keys = Object.keys({ ...state });
    });
    await build(root).steps[0]?.handler({});
    expect(keys).toEqual([]);
  });

  it("is a member of the world in a hook of a scenario, and `this`", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    let viaThis: unknown;
    root.After(function (this: any) {
      viaThis = this.state.has("order");
    });
    await build(root).hooks[0]?.handler({ world: {} });
    expect(viaThis).toBe(false);
  });
});

describe("the handles of a node: node.state.x", () => {
  it("get, set and has resolve through the running scenario", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", { state: { order: slot<number>() } });
    const orders = cafe.module("orders", { state: { receipt: slot<string>() } });
    const helper = (): string => {
      orders.state.receipt.set(`#${cafe.state.order.get()}`);
      return orders.state.receipt.get();
    };
    let seen: unknown[] = [];
    orders.Given("an order", () => {
      expect(cafe.state.order.has()).toBe(false);
      cafe.state.order.set(12);
    });
    orders.Then("a receipt", ({ state }: any) => {
      seen = [helper(), state.receipt, orders.state.order.get()];
    });
    const { steps } = build(orders);
    const raw = {};
    await steps[0]?.handler(raw);
    await steps[1]?.handler(raw);
    expect(seen).toEqual(["#12", "#12", 12]);
  });

  it("a module's handles include the inherited slots, a group's do not include the module's", () => {
    const root = defineSuite({ state: { a: slot<number>() } });
    const cafe = root.group("cafe", { state: { b: slot<number>() } });
    const orders = cafe.module("orders", { state: { c: slot<number>() } });
    expect(Object.keys(orders.state)).toEqual(["a", "b", "c"]);
    expect(Object.keys(cafe.state)).toEqual(["a", "b"]);
    expect(Object.keys(root.state)).toEqual(["a"]);
  });

  it("reading an unset slot through a handle is AM2507 too", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.Then("an order", () => root.state.order.get());
    const error = await failureOf(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2507");
  });

  it("outside a step or a hook there is no scenario (AM2510)", () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    const error = failure(() => root.state.order.get());
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("outside a running step or hook");
    expect(failure(() => root.state.order.set(1)).code).toBe("AM2510");
    expect(failure(() => root.state.order.has()).code).toBe("AM2510");
  });

  it("a node that does not see the slot cannot reach it (AM2510)", async () => {
    const root = defineSuite({});
    const one = root.group("one", { state: { mine: slot<number>() } });
    const two = root.group("two", {});
    two.Given("a peek", () => {
      one.state.mine.set(1);
    });
    const error = await failureOf(() => build(two).steps[0]?.handler({}));
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain('"mine" is declared on "one", and the running step belongs to "two"');
  });

  it("a module's step may use its group's handle, a group's step may not use a module's", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", { state: { order: slot<number>() } });
    const orders = cafe.module("orders", { state: { receipt: slot<string>() } });
    orders.Given("from below", () => cafe.state.order.set(1));
    cafe.Given("from above", () => orders.state.receipt.set("x"));
    await build(orders).steps[0]?.handler({});
    const error = await failureOf(() => build(cafe).steps[1]?.handler({}));
    expect(error.code).toBe("AM2510");
  });
});

describe("hooks that run once per feature file or rule have no scenario", () => {
  it("world.state throws AM2510 in BeforeFeature, AfterFeature, BeforeRule and AfterRule, naming all four", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.BeforeFeature(({ state }: any) => state);
    root.AfterFeature((world: any) => world.state);
    root.BeforeRule((world: any) => world.state);
    root.AfterRule(({ state }: any) => state);
    const built = build(root);
    expect(built.hooks).toHaveLength(4);
    for (const hook of built.hooks) {
      const error = await failureOf(() => hook.handler({ world: {} }));
      expect(error.code).toBe("AM2510");
      expect(error.message).toContain("BeforeFeature, AfterFeature, BeforeRule or AfterRule hook");
    }
  });

  it("a handle throws AM2510 there too", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.BeforeFeature(() => root.state.order.set(1));
    const error = await failureOf(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("State belongs to one scenario");
  });

  it("a handle throws AM2510 in a rule hook, naming the rule hooks", async () => {
    const root = defineSuite({ state: { order: slot<number>() } });
    root.BeforeRule(() => root.state.order.set(1));
    const error = await failureOf(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("BeforeFeature, AfterFeature, BeforeRule or AfterRule hook");
  });
});

describe("names that are properties of every object", () => {
  it("a slot may be called constructor, toString or __proto__: none is inherited from Object.prototype", async () => {
    const root = defineSuite({});
    const cafe = root.group("cafe", { state: { constructor: slot<number>(), toString: slot<string>() } } as never);
    const orders = cafe.module("orders", { state: { ["__proto__"]: slot<number>() } } as never);
    expect(Object.keys(readNode(cafe)?.own.state ?? {})).toEqual(["constructor", "toString"]);
    expect(Object.keys(readNode(orders)?.own.state ?? {})).toEqual(["__proto__"]);
    orders.Given("odd names", ({ state }: any) => {
      state.constructor = 1;
      state.toString = "two";
      state["__proto__"] = 3;
      expect([state.constructor, state.toString, state["__proto__"]]).toEqual([1, "two", 3]);
    });
    await build(orders).steps[0]?.handler({});
  });

  it("a redeclared slot named constructor is still checked against the ancestor that declared it", () => {
    const root = defineSuite({ state: { constructor: slot<number>() } } as never);
    expect(failure(() => root.group("cafe", { state: { constructor: response<number>("Count") } } as never)).code).toBe("AM2509");
  });
});

describe("work a step leaves behind", () => {
  it("a handle called after the step ended reaches no scenario (AM2510)", async () => {
    const root = defineSuite({ state: { value: slot<string>() } });
    let late: (() => void) | undefined;
    root.Given("a deferred write", () => {
      late = AsyncResource.bind(() => root.state.value.set("late"));
    });
    const { steps } = build(root);
    await steps[0]?.handler({});
    const error = failure(() => late?.());
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("outside a running step or hook");
  });
});

describe("work a step leaves behind, through the world", () => {
  it("a write through world.state after the step ended is AM2510 and leaves the newer value alone", async () => {
    const root = defineSuite({ state: { value: slot<string>() } });
    let late: (() => void) | undefined;
    root.Given("a deferred write", ({ state }: any) => {
      // bind keeps the step's async context, as a timer or a promise callback does
      late = AsyncResource.bind(() => {
        state.value = "late";
      });
    });
    root.Given("a newer write", ({ state }: any) => {
      state.value = "new";
    });
    root.Then("the value", ({ state }: any) => state.value);
    const { steps } = build(root);
    const raw = {};
    await steps[0]?.handler(raw);
    await steps[1]?.handler(raw);
    const error = failure(() => late?.());
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("left behind");
    await expect(Promise.resolve(steps[2]?.handler(raw))).resolves.toBe("new");
  });
});

describe("a step on a node outside the feature's chain (global scoping)", () => {
  it("has its own node's slots, and does not touch a same-named slot of the feature's node", async () => {
    const root = defineSuite({});
    const one = root.group("one", { state: { order: slot<string>(), onlyOne: slot<number>() } });
    const two = root.group("two", { state: { order: slot<string>() } });
    one.Given("one writes", ({ state }: any) => {
      state.order = "from one";
      state.onlyOne = 1;
      one.state.order.set("from one, through the handle");
    });
    two.Given("two writes", ({ state }: any) => {
      state.order = "from two";
    });
    two.Then("two reads", ({ state }: any) => state.order);
    // The feature is on group "two"; the registrations of both groups are offered to it.
    const meta = readNode(two) as NodeMeta;
    const registrations = getRegistry().registrations;
    const built = createTreeEnvironment({
      feature: { name: "Feature", tags: [], uri: "features/test.feature" },
      node: meta.path,
      chain: chainOf(meta),
      steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
      hooks: [],
    }) as unknown as Built;
    const raw = {};
    await built.steps[0]?.handler(raw);
    expect((await failureOf(() => built.steps[2]?.handler(raw))).code).toBe("AM2507");
    await built.steps[1]?.handler(raw);
    await expect(Promise.resolve(built.steps[2]?.handler(raw))).resolves.toBe("from two");
  });
});
