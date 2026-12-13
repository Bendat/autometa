/* eslint-disable @typescript-eslint/no-explicit-any */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  SuiteTreeError,
  defineEnv,
  defineMatcher,
  defineParameterType,
  defineStepPack,
  defineSuite,
  e,
  getRegistry,
  need,
  readNode,
  readPack,
  resetRegistry,
  response,
  slot,
} from "../index";
import { captureSourceOutside, readStepSourceInEffect, registerPackAttachHook, withStepSource, type PackAttachContext } from "../internal";
import { createTreeEnvironment } from "../executor";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";

/**
 * Step packs (E8, D-75, D-83): steps defined once and attached to a node with `use`, with state of their own that only
 * their steps and the pack's handle reach.
 */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

interface Built {
  readonly environment: Record<string, unknown>;
  readonly steps: readonly { readonly handler: (...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
  readonly registrations: readonly StepRegistration[];
}

/** The environment of a feature on `node`: the steps its chain can see, as a run's collector hands them over. */
const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const paths = new Set(chain.map((entry) => entry.path));
  const registry = getRegistry();
  const steps = registry.registrations.filter(
    (entry): entry is StepRegistration => entry.kind === "step" && paths.has(entry.node) && entry.owner === registry.nodes.get(entry.node)
  );
  const hooks = registry.registrations.filter((entry): entry is HookRegistration => entry.kind === "hook" && paths.has(entry.node));
  const built = createTreeEnvironment({ feature: { name: "Feature", tags: [], uri: "features/test.feature" }, node: meta.path, chain, steps, hooks }) as unknown as Omit<Built, "registrations">;
  return { ...built, registrations: steps };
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

const statusCode = defineParameterType({ name: "statusCode", regexp: /\d{3}/, transformer: (text) => Number(text) });

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) {
    rmSync(dir, { recursive: true, force: true });
  }
});

beforeEach(() => {
  resetRegistry();
});

describe("defineStepPack", () => {
  it("makes a frozen pack with a name, and registers its steps once, when it is attached", () => {
    const calls: string[] = [];
    const pack = defineStepPack("greeting", {}, ({ Given, Then }) => {
      calls.push("register");
      Given("a hello", () => undefined);
      Then("a goodbye", { timeout: 50 }, () => undefined);
    });
    expect(pack.name).toBe("greeting");
    expect(pack.kind).toBe("stepPack");
    expect(Object.isFrozen(pack)).toBe(true);
    expect(calls).toEqual(["register"]);
    expect(getRegistry().registrations).toEqual([]);
    const meta = readPack(pack);
    expect(meta?.steps.map((step) => [step.keyword, step.expression])).toEqual([
      ["Given", "a hello"],
      ["Then", "a goodbye"],
    ]);
    expect(meta?.steps[1]?.options).toEqual({ timeout: 50 });
  });

  it("is read by readPack and by nothing else", () => {
    expect(readPack(defineStepPack("x", {}, () => undefined))).toBeDefined();
    expect(readPack({ kind: "stepPack", name: "x" })).toBeUndefined();
    expect(readPack(null)).toBeUndefined();
  });

  it("refuses what is not a pack declaration (AM2502)", () => {
    expect(failure(() => defineStepPack("", {}, () => undefined)).code).toBe("AM2502");
    expect(failure(() => defineStepPack(" x", {}, () => undefined)).code).toBe("AM2502");
    expect(failure(() => defineStepPack(1 as never, {} as never, () => undefined)).message).toContain("the pack's name first");
    expect(failure(() => defineStepPack("x", {} as never, undefined as never)).message).toContain("a function as its last argument");
    expect(failure(() => defineStepPack("x", { other: 1 } as never, () => undefined)).message).toContain('unknown option "other"');
    expect(failure(() => defineStepPack("x", { requires: { world: {} } } as never, () => undefined)).message).toContain("need<");
    expect(failure(() => defineStepPack("x", { requires: { parameterTypes: [{}] } } as never, () => undefined)).message).toContain("defineParameterType");
    expect(failure(() => defineStepPack("x", { requires: { other: 1 } } as never, () => undefined)).message).toContain('unknown key "other"');
    expect(failure(() => defineStepPack("x", { state: { a: 1 } } as never, () => undefined)).message).toContain("state.a is not a slot");
    expect(failure(() => defineStepPack("x", { state: [] } as never, () => undefined)).code).toBe("AM2502");
  });

  it("refuses a malformed step, and a step registered after the pack was defined (AM2502)", () => {
    expect(failure(() => defineStepPack("x", {}, ({ Given }) => Given("", () => undefined))).message).toContain("step text");
    expect(failure(() => defineStepPack("x", {}, ({ Given }) => Given("a step", {} as never))).message).toContain("handler function");
    expect(failure(() => defineStepPack("x", {}, ({ Given }) => Given("a step", 1 as never, () => undefined))).message).toContain("options");
    let late: ((text: string, handler: () => void) => void) | undefined;
    defineStepPack("y", {}, ({ When }) => {
      late = When as never;
    });
    expect(failure(() => late?.("a late step", () => undefined)).message).toContain("after its register function returned");
  });

  it("refuses a pack step with tags, as a node does (AM2502, D-98)", () => {
    const tagged = (({ Given }: { Given: (e: string, o: object, h: () => void) => void }) =>
      Given("a slow cup", { tags: "@slow" }, () => undefined)) as never;
    const error = failure(() => defineStepPack("cafe", {}, tagged));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain(
      'Given("a slow cup") in the step pack "cafe": Steps don\'t take tags. Put the step on the group or module it belongs to, or use a hook with `tags`.'
    );
  });

  it("refuses a register function that returns a promise (AM2502), and keeps its late steps from surfacing", async () => {
    const rejections: unknown[] = [];
    const seen = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", seen);
    try {
      const error = failure(() =>
        defineStepPack("late", {}, (async ({ Given }: { Given: (text: string, run: () => void) => void }) => {
          Given("one", () => undefined);
          await Promise.resolve();
          Given("two", () => undefined);
        }) as never)
      );
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain('defineStepPack("late"): the register function returned a promise');
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", seen);
    }
  });

  it("gives a step of a pack that ships in an @autometa package that package's own file as its source", () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "autometa-pack-source-")));
    scratch.push(dir);
    const packageDir = join(dir, "node_modules", "@autometa", "fake-steps");
    mkdirSync(join(packageDir, "dist"), { recursive: true });
    writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "@autometa/fake-steps", main: "dist/index.cjs" }));
    const file = join(packageDir, "dist", "index.cjs");
    writeFileSync(
      file,
      'exports.fakeSteps = (define) => define("fake-steps", {}, ({ Given }) => {\n  Given("a fake step", () => {});\n});\n'
    );
    const { fakeSteps } = createRequire(join(dir, "app.cjs"))("@autometa/fake-steps") as {
      fakeSteps: (define: typeof defineStepPack) => ReturnType<typeof defineStepPack>;
    };
    const pack = fakeSteps(defineStepPack);
    defineSuite({ use: [pack as never] });
    // Not a frame inside suite-tree's own dist or source, which would be the same for every pack.
    expect((getRegistry().registrations as StepRegistration[])[0]?.source).toMatchObject({ file, line: 2 });
  });

  describe("a library that registers steps on a project's behalf", () => {
    const library = "@autometa/fake-mapper";
    const project = (): { readonly user: string; readonly mapper: string; readonly call: (...args: unknown[]) => unknown } => {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), "autometa-step-source-")));
      scratch.push(dir);
      const packageDir = join(dir, "node_modules", "@autometa", "fake-mapper");
      mkdirSync(join(packageDir, "dist"), { recursive: true });
      mkdirSync(join(dir, "app"), { recursive: true });
      writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: library, main: "dist/index.cjs" }));
      writeFileSync(join(dir, "app", "package.json"), JSON.stringify({ name: "cafe-app", private: true }));
      const mapper = join(packageDir, "dist", "index.cjs");
      writeFileSync(
        mapper,
        [
          "exports.mapOrders = (internal, define, plain) => {",
          "  const source = internal.captureSourceOutside(" + JSON.stringify(library) + ");",
          '  return internal.withStepSource(plain ? undefined : source, () => define("orders", {}, ({ Given }) => {',
          '    Given("an order is placed", () => {});',
          "  }));",
          "};",
          "",
        ].join("\n")
      );
      const user = join(dir, "app", "pack.cjs");
      writeFileSync(
        user,
        [
          'const { mapOrders } = require("@autometa/fake-mapper");',
          "exports.build = (internal, define, plain) => {",
          "  return mapOrders(internal, define, plain);",
          "};",
          "",
        ].join("\n")
      );
      return { user, mapper, call: createRequire(join(dir, "app", "x.cjs"))("./pack.cjs").build };
    };
    const internal = { captureSourceOutside, withStepSource };

    it("locates each step where the project called the library", () => {
      const where = project();
      const pack = where.call(internal, defineStepPack, false) as ReturnType<typeof defineStepPack>;
      expect(readPack(pack)?.steps[0]?.source).toMatchObject({ file: where.user, line: 3 });
      defineSuite({ use: [pack as never] });
      expect((getRegistry().registrations as StepRegistration[])[0]?.source).toMatchObject({ file: where.user, line: 3 });
    });

    it("keeps the library's own location for a step when no source is handed over, and after the call returns", () => {
      const where = project();
      const pack = where.call(internal, defineStepPack, true) as ReturnType<typeof defineStepPack>;
      expect(readPack(pack)?.steps[0]?.source).toMatchObject({ file: where.mapper, line: 4 });
      expect(readStepSourceInEffect()).toBeUndefined();
      // Nested, the inner call's source holds inside it and the outer one's is back after it.
      const outer = { file: "outer.ts", line: 1 };
      withStepSource(outer, () => {
        withStepSource({ file: "inner.ts", line: 2 }, () => expect(readStepSourceInEffect()).toEqual({ file: "inner.ts", line: 2 }));
        expect(readStepSourceInEffect()).toBe(outer);
      });
      expect(readStepSourceInEffect()).toBeUndefined();
    });
  });

  it("an anchored pack is told from a named one by its first argument", () => {
    const root = defineSuite({});
    const pack = defineStepPack(root, "anchored", ({ When }) => When("an anchored step", () => undefined));
    expect(readPack(pack)?.anchor).toBe(readNode(root));
    expect(failure(() => defineStepPack(root, "bad", { requires: {} } as never, () => undefined)).message).toContain("no requires");
    expect(readPack(defineStepPack(root, "with-state", { state: { a: slot<number>() } }, () => undefined))?.state).toEqual({ a: { kind: "slot" } });
  });

  it("need() is a marker with no data", () => {
    expect(Object.keys(need<{ http: object }>())).toEqual([]);
    expect(Object.isFrozen(need<{ http: object }>())).toBe(true);
  });
});

describe("use", () => {
  it("attaches a pack's steps to the node, in the order the pack wrote them, and lists the pack in the decl", () => {
    const pack = defineStepPack("greeting", {}, ({ Given, Then }) => {
      Given("a hello", () => undefined);
      Then("a goodbye", () => undefined);
    });
    const root = defineSuite({});
    const shop = root.group("shop", { use: [pack] });
    root.Given("a root step", () => undefined);
    const registrations = getRegistry().registrations as StepRegistration[];
    expect(registrations.map((entry) => [entry.node, entry.expression, entry.pack?.name])).toEqual([
      ["shop", "a hello", "greeting"],
      ["shop", "a goodbye", "greeting"],
      ["root", "a root step", undefined],
    ]);
    expect(registrations[0]?.owner).toBe(readNode(shop));
    expect(shop.decl.own.packs).toEqual(["greeting"]);
    expect(root.decl.own.packs).toEqual([]);
    expect(Object.isFrozen(readNode(shop)?.own.packs)).toBe(true);
  });

  it("is visible to the modules of a group, and to nothing beside it", () => {
    const pack = defineStepPack("greeting", {}, ({ Given }) => Given("a hello", () => undefined));
    const root = defineSuite({});
    const shop = root.group("shop", { use: [pack] });
    const till = shop.module("till");
    const bar = root.group("bar");
    expect(build(till).registrations.map((entry) => entry.expression)).toEqual(["a hello"]);
    expect(build(shop).registrations).toHaveLength(1);
    expect(build(bar).registrations).toHaveLength(0);
  });

  it("attached at the root, reaches every node below", () => {
    const pack = defineStepPack("greeting", {}, ({ Given }) => Given("a hello", () => undefined));
    const root = defineSuite({ use: [pack] });
    const bar = root.group("bar").module("stool");
    expect(build(bar).registrations.map((entry) => entry.node)).toEqual(["root"]);
  });

  it("registers the pack on every node that lists it, once each, and lists it in each decl", () => {
    const pack = defineStepPack("greeting", {}, ({ Given }) => Given("a hello", () => undefined));
    const root = defineSuite({ use: [pack] });
    const shop = root.group("shop", { use: [pack, pack] });
    const till = shop.module("till", { use: [pack] });
    expect((getRegistry().registrations as StepRegistration[]).map((entry) => entry.node)).toEqual(["root", "shop", "shop/till"]);
    expect(shop.decl.own.packs).toEqual(["greeting"]);
    expect(till.decl.own.packs).toEqual(["greeting"]);
  });

  it("takes the same pack on two siblings, once each", () => {
    const pack = defineStepPack("greeting", {}, ({ Given }) => Given("a hello", () => undefined));
    const root = defineSuite({});
    root.group("one", { use: [pack] });
    root.group("two", { use: [pack] });
    expect((getRegistry().registrations as StepRegistration[]).map((entry) => entry.node)).toEqual(["one", "two"]);
  });

  it("refuses what is not a list of packs (AM2502)", () => {
    expect(failure(() => defineSuite({ use: "greeting" } as never)).message).toContain("must be a list of step packs");
    expect(failure(() => defineSuite({ use: [{}] } as never)).message).toContain("not a step pack");
    expect(() => defineSuite({ use: [] })).not.toThrow();
  });

  it("refuses two different packs with one name on a chain (AM2527), and says where the first is", () => {
    const first = defineStepPack("greeting", {}, () => undefined);
    const second = defineStepPack("greeting", {}, () => undefined);
    const root = defineSuite({ use: [first] });
    const above = failure(() => root.group("shop", { use: [second] }));
    expect(above.code).toBe("AM2527");
    expect(above.message).toContain('a step pack named "greeting" is already in use on a node above');
    const same = failure(() => defineSuite({ use: [first, second] }));
    expect(same.code).toBe("AM2527");
    expect(same.message).toContain("in this node's use");
    expect(() => root.group("fine", { use: [first] })).not.toThrow();
  });

  it("refuses a pack that needs a parameter type the node lacks (AM2528), and takes one the node or its ancestors have", () => {
    const pack = defineStepPack("status", { requires: { parameterTypes: [statusCode] } }, ({ Then }) => Then("the status is {statusCode}", () => undefined));
    const bare = defineSuite({});
    const error = failure(() => bare.group("shop", { use: [pack] as never }));
    expect(error.code).toBe("AM2528");
    expect(error.message).toContain('the step pack "status" needs the parameter type {statusCode}, which this node does not provide');
    resetRegistry();
    expect(() => defineSuite({ parameterTypes: [statusCode], use: [pack] })).not.toThrow();
    resetRegistry();
    expect(() => defineSuite({ parameterTypes: [statusCode] }).group("shop", { use: [pack] })).not.toThrow();
    const several = defineStepPack("several", { requires: { parameterTypes: [statusCode, defineParameterType({ name: "size", regexp: /S|M/, transformer: (s) => s })] } }, () => undefined);
    resetRegistry();
    expect(failure(() => defineSuite({ use: [several] as never })).message).toContain("{statusCode}, {size}");
  });

  it("refuses an anchored pack attached outside its anchor's descendants (AM2528)", () => {
    const root = defineSuite({});
    const admin = root.group("admin");
    const pack = defineStepPack(admin, "admin-extras", ({ When }) => When("an admin step", () => undefined));
    expect(() => admin.module("users", { use: [pack] })).not.toThrow();
    const sibling = failure(() => root.group("public", { use: [pack] }));
    expect(sibling.code).toBe("AM2528");
    expect(sibling.message).toContain('is typed by "admin", and this node is not below it');
    expect(failure(() => defineSuite({ use: [pack] })).code).toBe("AM2528");
  });
});

describe("a pack's steps in a run", () => {
  it("run with the world of the node the pack is attached to, not the running one's", async () => {
    const seen: string[] = [];
    const pack = defineStepPack("greeting", {}, ({ When }) => {
      When("a hello", (world) => {
        seen.push(Object.getOwnPropertyNames((world as unknown as { state: object }).state).join(","));
      });
    });
    const root = defineSuite({});
    const shop = root.group("shop", { state: { customer: slot<string>() }, use: [pack] });
    const till = shop.module("till", { state: { drawer: slot<number>() } });
    const { steps } = build(till);
    await steps[0]?.handler({});
    // The group's slot is there and the module's is not: the step belongs to the group.
    expect(seen).toEqual(["customer,has"]);
  });

  it("a group that overrides a fixture and attaches the pack again runs the pack's steps with its own world", async () => {
    const seen: unknown[] = [];
    const pack = defineStepPack("greeting", {}, ({ When }) => {
      When("a hello", ({ app }: any) => {
        seen.push(app.http);
      });
    });
    const root = defineSuite({ use: [pack], fixtures: () => ({ http: () => "root http" }) } as never);
    const shop = root.group("shop", { use: [pack], fixtures: ({ override }: any) => ({ http: override(() => "shop http") }) } as never);
    const quiet = root.group("quiet", {});
    const { registrations } = build(shop);
    expect(registrations.map((entry) => entry.node)).toEqual(["root", "shop"]);
    expect(build(quiet).registrations.map((entry) => entry.node)).toEqual(["root"]);
    // The nearer copy is the group's, and it reads the group's http; the root's copy still reads the root's.
    await build(shop).steps[1]?.handler({});
    await build(quiet).steps[0]?.handler({});
    expect(seen).toEqual(["shop http", "root http"]);
  });

  it("attaches to a node whose own method-form fixtures provide what the pack needs (D-71, D-75)", async () => {
    const seen: unknown[] = [];
    const pack = defineStepPack("greeting", { requires: { world: need<{ app: { http: string } }>() } }, ({ When }) => {
      When("a hello", ({ app }) => {
        seen.push(app.http);
      });
    });
    // The need is a type: nothing of it is checked at run time, so a node with fixtures of its own attaches like any other.
    const root = defineSuite({});
    const shop = root.group("shop", {
      fixtures({ fixture }) {
        return { http: fixture(() => "shop http") };
      },
      use: [pack],
    });
    const { registrations, steps } = build(shop);
    expect(registrations.map((entry) => entry.node)).toEqual(["shop"]);
    expect(readNode(shop)?.own.packs.map((entry) => entry.name)).toEqual(["greeting"]);
    await steps[0]?.handler({ app: { http: "shop http" } });
    expect(seen).toEqual(["shop http"]);
  });

  it("see the parameter types of the chain, and convert with them", async () => {
    const seen: unknown[] = [];
    const pack = defineStepPack("status", { requires: { parameterTypes: [statusCode] } }, ({ Then }) => {
      Then("the status is {statusCode}", (code) => {
        seen.push(code);
      });
    });
    const root = defineSuite({ parameterTypes: [statusCode], use: [pack] });
    const built = build(root);
    // The runner converts the text and calls the step with the world first; the test hands over what it would.
    await built.steps[0]?.handler({}, 404);
    expect(seen).toEqual([404]);
  });
});

describe("a pack's private state (D-83)", () => {
  const makePack = () =>
    defineStepPack("order-steps", { state: { order: slot<{ id: number }>(), placed: response<string>("Place Order") } }, ({ Given, Then, state }) => {
      Given("an order {int}", (id: number) => {
        state.order.set({ id });
      });
      Then("the order is {int}", (id: number) => {
        expect(state.order.get()).toEqual({ id });
      });
      Then("an order is not kept", () => {
        expect(state.order.has()).toBe(false);
      });
    });

  it("is shared by the pack's own steps within a scenario, and starts empty in the next", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ use: [orderSteps] });
    const { steps } = build(root);
    const scenario = {};
    await steps[0]?.handler(scenario, 7);
    await steps[1]?.handler(scenario, 7);
    // "an order is not kept" holds in a scenario nothing was set in, and fails in the one that did.
    await steps[2]?.handler({});
    await expect(Promise.resolve(steps[2]?.handler(scenario))).rejects.toThrow();
  });

  it("is reached from outside only through the pack's handle, in a step of a node that has the pack", async () => {
    const orderSteps = makePack();
    const root = defineSuite({});
    const shop = root.group("shop", { use: [orderSteps] });
    const till = shop.module("till");
    let read: unknown;
    till.Then("the till sees the order", () => {
      read = orderSteps.state.order.get();
    });
    const { steps } = build(till);
    const scenario = {};
    await steps[0]?.handler(scenario, 9);
    await steps[steps.length - 1]?.handler(scenario);
    expect(read).toEqual({ id: 9 });
  });

  it("is never on the world: a node's state has no pack slot, a pack's world has no state", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ state: { note: slot<string>() }, use: [orderSteps] });
    let keys: string[] = [];
    let has = true;
    root.Then("the world is checked", ({ state }: any) => {
      keys = Object.getOwnPropertyNames(state);
      has = "order" in state;
      expect(() => state.has("order")).toThrow(/no state slot of that name/);
    });
    const { steps } = build(root);
    await steps[steps.length - 1]?.handler({});
    expect(keys).toEqual(["note", "has"]);
    expect(has).toBe(false);
  });

  it("is one store for every attachment of the pack on a chain", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ use: [orderSteps] });
    const shop = root.group("shop", { use: [orderSteps] });
    const till = shop.module("till", { use: [orderSteps] });
    const reads: unknown[] = [];
    root.Then("the root reads", () => reads.push(orderSteps.state.order.get()));
    till.Then("the till reads", () => reads.push(orderSteps.state.order.get()));
    const { steps } = build(till);
    const scenario = {};
    await steps[0]?.handler(scenario, 3);
    await steps[steps.length - 2]?.handler(scenario);
    await steps[steps.length - 1]?.handler(scenario);
    expect(reads).toEqual([{ id: 3 }, { id: 3 }]);
  });

  it("is not shared with another pack, and not with a node's slot of the same name", async () => {
    const one = defineStepPack("one", { state: { value: slot<string>() } }, ({ When, state }) => When("one sets", () => state.value.set("one")));
    const two = defineStepPack("two", { state: { value: slot<string>() } }, ({ When, state }) => {
      When("two reads", () => {
        seen.push(`two:${state.value.has()}`);
      });
    });
    const seen: string[] = [];
    const root = defineSuite({ state: { value: slot<string>() }, use: [one, two] });
    root.Then("the node reads", ({ state }: any) => {
      seen.push(`node:${state.has("value")}`);
    });
    const scenario = {};
    const { steps } = build(root);
    await steps[0]?.handler(scenario);
    await steps[1]?.handler(scenario);
    await steps[2]?.handler(scenario);
    expect(seen).toEqual(["two:false", "node:false"]);
    expect(one.state.value).not.toBe(two.state.value);
  });

  it("keeps a handle out of a node that does not have the pack (AM2510)", async () => {
    const orderSteps = makePack();
    const root = defineSuite({});
    const shop = root.group("shop", { use: [orderSteps] });
    const bar = root.group("bar");
    bar.Then("the bar reads the shop's order", () => orderSteps.state.order.get());
    shop.Then("the shop reads", () => orderSteps.state.order.has());
    const { steps } = build(bar);
    const error = await failureOf(() => steps[0]?.handler({}));
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain('order-steps.state.order.get()');
    expect(error.message).toContain('"bar", which has no step pack "order-steps" in use');
  });

  it("keeps a handle out of code that is not a step or hook (AM2510)", () => {
    const orderSteps = makePack();
    defineSuite({ use: [orderSteps] });
    const error = failure(() => orderSteps.state.order.get());
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("outside a running step or hook");
  });

  it("keeps a handle out of the hooks that run once per feature (AM2510)", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ use: [orderSteps] });
    root.BeforeFeature(() => orderSteps.state.order.has());
    const { hooks } = build(root);
    const error = await failureOf(() => hooks[0]?.handler({ world: {} }));
    expect(error.code).toBe("AM2510");
    expect(error.message).toContain("BeforeFeature, AfterFeature, BeforeRule or AfterRule");
  });

  it("works in a hook of a node that has the pack", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ use: [orderSteps] });
    let before: unknown;
    root.Before(() => {
      before = orderSteps.state.order.has();
    });
    let read: unknown;
    root.Then("it is there", () => {
      read = orderSteps.state.order.get();
    });
    const { steps, hooks } = build(root);
    const scenario = {};
    await hooks[0]?.handler({ world: scenario });
    expect(before).toBe(false);
    await steps[0]?.handler(scenario, 1);
    await steps[steps.length - 1]?.handler(scenario);
    expect(read).toEqual({ id: 1 });
  });

  it("is reached by a cleanup a step registered, which runs at the end of the scenario", async () => {
    const log: unknown[] = [];
    const resources = defineStepPack("resource", { state: { connection: slot<string>() } }, ({ Given, state }) => {
      Given("a resource is open", ({ cleanup }: any) => {
        state.connection.set("opened");
        cleanup.add("close it", () => {
          log.push(state.connection.get());
        });
      });
    });
    const root = defineSuite({ use: [resources] });
    const built = build(root);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    expect(log).toEqual([]);
    await endScenario(built, scenario);
    expect(log).toEqual(["opened"]);
    // The next scenario starts empty, and its own cleanup reads its own value.
    const next = {};
    await built.steps[0]?.handler(next);
    await endScenario(built, next);
    expect(log).toEqual(["opened", "opened"]);
  });

  it("is reached by a cleanup that a hook of the node registered, through the pack's handle", async () => {
    const log: unknown[] = [];
    const resources = defineStepPack("resource", { state: { connection: slot<string>() } }, ({ Given, state }) => {
      Given("a resource is open", () => {
        state.connection.set("opened");
      });
    });
    const root = defineSuite({ use: [resources] });
    root.Before(({ cleanup }: any) => {
      cleanup.add("check", () => {
        log.push(resources.state.connection.has() ? resources.state.connection.get() : "nothing");
      });
    });
    const built = build(root);
    const scenario = {};
    await built.hooks[0]?.handler({ world: scenario });
    await built.steps[0]?.handler(scenario);
    await endScenario(built, scenario);
    expect(log).toEqual(["opened"]);
  });

  it("is refused to a callback that outlives the scenario, even one a cleanup started", async () => {
    const resources = defineStepPack("resource", { state: { connection: slot<string>() } }, ({ Given, state }) => {
      Given("a resource is open", ({ cleanup }: any) => {
        state.connection.set("opened");
        cleanup.add("close it", () => {
          later = new Promise((resolve) => setTimeout(resolve, 5)).then(() => state.connection.get());
          later.catch(() => undefined);
        });
        stepLater = new Promise((resolve) => setTimeout(resolve, 5)).then(() => state.connection.get());
        stepLater.catch(() => undefined);
      });
    });
    let later: Promise<unknown> | undefined;
    let stepLater: Promise<unknown> | undefined;
    const root = defineSuite({ use: [resources] });
    const built = build(root);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    await endScenario(built, scenario);
    expect((await failureOf(() => stepLater)).code).toBe("AM2510");
    expect((await failureOf(() => later)).code).toBe("AM2510");
  });

  it("keeps a handle out of a cleanup that a callback left behind registered after its step ended", async () => {
    const log: unknown[] = [];
    const resources = defineStepPack("resource", { state: { connection: slot<string>() } }, ({ Given, state }) => {
      Given("a resource is open", ({ cleanup }: any) => {
        state.connection.set("opened");
        setTimeout(() => cleanup.add("late", () => { try { log.push(state.connection.get()); } catch (error) { log.push((error as SuiteTreeError).code); } }), 5);
      });
    });
    const root = defineSuite({ use: [resources] });
    const built = build(root);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await endScenario(built, scenario);
    expect(log).toEqual(["AM2510"]);
  });

  it("can be read from outside but not written: the pack's handle has get and has, and set is for its own steps", () => {
    const orderSteps = makePack();
    expect(Object.keys(orderSteps.state.order).sort()).toEqual(["get", "has"]);
    expect(Object.isFrozen(orderSteps.state)).toBe(true);
    expect("set" in orderSteps.state.order).toBe(false);
    expect(() => (orderSteps.state.order as unknown as { set(value: unknown): void }).set({ id: 1 })).toThrow(TypeError);
  });

  it("reads of an unset slot are AM2507 and name the pack, the phrase and the steps that assign it", async () => {
    const orderSteps = makePack();
    const root = defineSuite({ use: [orderSteps] });
    root.Then("the placed slot is read", () => orderSteps.state.placed.get());
    const { steps } = build(root);
    const error = await failureOf(() => steps[steps.length - 1]?.handler({}));
    expect(error.code).toBe("AM2507");
    expect(error.message).toContain('State slot "placed" ("Place Order") of the step pack "order-steps" was read before anything set it');
    const order = await failureOf(() => steps[1]?.handler({}, 5));
    expect(order.message).toContain('State slot "order" of the step pack "order-steps"');
    expect(order.message).toContain('Assigned by: "an order {int}"');
  });

  it("belongs to an anchored pack too", async () => {
    const root = defineSuite({});
    const shop = root.group("shop");
    const pack = defineStepPack(shop, "till-steps", { state: { cash: slot<number>() } }, ({ Given, Then, state }) => {
      Given("the till holds {int}", (cash: number) => state.cash.set(cash));
      Then("the till holds {int} still", (cash: number) => expect(state.cash.get()).toBe(cash));
    });
    const till = shop.module("till", { use: [pack] });
    const { steps } = build(till);
    const scenario = {};
    await steps[0]?.handler(scenario, 12);
    await steps[1]?.handler(scenario, 12);
  });

  it("refuses duplicate response phrases within a pack, against a node, or across packs (AM2529), while allowing re-attaching the same pack", () => {
    const inOnePack = failure(() =>
      defineStepPack("dup", { state: { a: response("Place Order"), b: response("Place Order") } }, () => undefined)
    );
    expect(inOnePack.code).toBe("AM2529");

    const packA = defineStepPack("pack-a", { state: { order: response("Place Order") } }, () => undefined);
    const packB = defineStepPack("pack-b", { state: { order: response("Place Order") } }, () => undefined);

    resetRegistry();
    const vsNode = failure(() => defineSuite({ state: { order: response("Place Order") }, use: [packA] }));
    expect(vsNode.code).toBe("AM2529");

    resetRegistry();
    const vsAncestorPack = failure(() => {
      const root = defineSuite({ use: [packA] });
      root.group("child", { use: [packB] });
    });
    expect(vsAncestorPack.code).toBe("AM2529");

    resetRegistry();
    const vsChildNode = failure(() => {
      const root = defineSuite({ use: [packA] });
      root.group("child", { state: { placed: response("Place Order") } });
    });
    expect(vsChildNode.code).toBe("AM2529");

    // Re-attaching the same pack on a descendant (D-88) does not collide with itself.
    resetRegistry();
    expect(() => {
      const root = defineSuite({ use: [packA] });
      root.group("child", { use: [packA] });
    }).not.toThrow();
  });

  it("invokes registered internal attach hook with node path, env keys, and visible matchers without symbol leaks", () => {
    const seen: PackAttachContext[] = [];
    const hooked = defineStepPack("hooked", {}, () => undefined);
    registerPackAttachHook(hooked, (ctx) => seen.push(ctx));
    expect(Object.getOwnPropertySymbols(hooked)).toEqual([Symbol.for("@autometa/suite-tree/pack")]);
    const toBeEven = defineMatcher({ check: (v: number) => ({ pass: v % 2 === 0 }) });
    const toBeOdd = defineMatcher({ check: (v: number) => ({ pass: v % 2 === 1 }) });
    const root = defineSuite({
      env: defineEnv({ API_URL: e.url() }),
      assertions: { matchers: { toBeEven } },
    });
    root.group("orders", {
      env: (parent) => ({ ...parent, ORDERS_KEY: e.string() }),
      assertions: { matchers: { toBeOdd } },
      use: [hooked],
    });
    expect(seen).toEqual([
      { node: "orders", envKeys: ["API_URL", "ORDERS_KEY"], matchers: ["toBeOdd", "toBeEven"] },
    ]);
  });
});
