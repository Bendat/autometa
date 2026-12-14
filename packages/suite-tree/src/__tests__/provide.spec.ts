/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, named, provide, provideFrom, readNode, resetRegistry, token as writtenToken } from "../index";
import type { NamedToken } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endCurrentEpoch, endEpoch, epochOf } from "../fixture-runtime";

/**
 * Class composition (D-177): `provide(Class)` declares a class as a fixture, its dependencies explicit, and the engine
 * that creates, orders and tears down fixtures does the rest. These cases run the executor's worlds the way a host does
 * (`fixtures-runtime.spec.ts` does the same for the plain factories).
 */

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly environment: Record<string, any>;
}
type Hook = { type: string; options: { order?: number }; handler: (context: unknown) => unknown };

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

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

const hooksOf = (built: Built): Hook[] => Array.from((built.environment["getPlan"]() as { hooksById: Map<string, Hook> }).hooksById.values());
const endScenario = (built: Built): Hook =>
  hooksOf(built).find((hook) => hook.type === "afterScenario" && hook.options.order === Number.MIN_SAFE_INTEGER) as Hook;

const failure = async (run: () => unknown): Promise<SuiteTreeError> => {
  try {
    await run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

/** A token of a name the test's nodes will declare: the node is only there for the types. */
const token = <T = unknown>(name: string): NamedToken<string, T> => named({} as never, name as never) as unknown as NamedToken<string, T>;

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

const asyncDispose: symbol = (Symbol as unknown as { asyncDispose: symbol }).asyncDispose;

describe("provide(Class)", () => {
  it("builds the class from its explicit deps, once per scenario, and only when something reads it", async () => {
    const log: string[] = [];
    class Till {
      constructor() { log.push("till built"); }
    }
    class Orders {
      static deps = [Till, token<string>("label")] as const;
      constructor(readonly till: Till, readonly label: string) { log.push("orders built"); }
    }
    class Unread {
      constructor() { log.push("unread built"); }
    }
    const root = defineSuite({
      fixtures: ({ layers, fixture }: any) =>
        layers(
          { label: fixture(() => "corner", { scope: "scenario" }), till: provide(Till) },
          { orders: provide(Orders), unread: provide(Unread) }
        ),
    } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders, app.orders); });
    const feature = build(root);
    expect(log).toEqual([]);
    await feature.steps[0]?.handler({});
    expect(log).toEqual(["till built", "orders built"]);
    expect(seen[0]).toBe(seen[1]);
    expect(seen[0]).toBeInstanceOf(Orders);
    expect(seen[0].till).toBeInstanceOf(Till);
    expect(seen[0].label).toBe("corner");
  });

  it("hands in the world's own members by name: env, cleanup", async () => {
    class Menu {
      static deps = [token<{ SHOP: string }>("env"), token<{ add: (label: string, fn: () => unknown) => void }>("cleanup")] as const;
      constructor(readonly env: { SHOP: string }, readonly cleanup: { add: (label: string, fn: () => unknown) => void }) {}
    }
    const root = defineSuite({ fixtures: () => ({ menu: provide(Menu) }) } as never);
    const seen: any[] = [];
    root.Given("a menu", ({ app }: any) => { seen.push(app.menu); });
    await build(root).steps[0]?.handler({});
    expect(typeof seen[0].env).toBe("object");
    expect(typeof seen[0].cleanup.add).toBe("function");
  });

  it("awaits init() before anyone reads the instance, even a class read only through another class", async () => {
    const log: string[] = [];
    class Session {
      token = "";
      async init() {
        await new Promise((resolve) => setTimeout(resolve, 5));
        this.token = "t-1";
        log.push("session ready");
      }
    }
    class Orders {
      static deps = [Session] as const;
      constructor(readonly session: Session) {
        log.push(`orders built with ${session.token}`);
      }
    }
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ session: provide(Session) }, { orders: provide(Orders) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    await build(root).steps[0]?.handler({});
    expect(log).toEqual(["session ready", "orders built with t-1"]);
    expect(seen[0].session.token).toBe("t-1");
  });

  it("disposes in the reverse order of creation, through dispose() and through Symbol.asyncDispose", async () => {
    const log: string[] = [];
    class Till {
      dispose() { log.push("till down"); }
    }
    class Printer {
      async [asyncDispose as never](): Promise<void> {
        log.push("printer down");
      }
    }
    class Orders {
      static deps = [Till, Printer] as const;
      constructor(readonly till: Till, readonly printer: Printer) {}
      dispose() { log.push("orders down"); }
    }
    const root = defineSuite({
      fixtures: ({ layers }: any) => layers({ till: provide(Till), printer: provide(Printer) }, { orders: provide(Orders) }),
    } as never);
    root.Given("an order", ({ app }: any) => void app.orders);
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    expect(log).toEqual([]);
    await endScenario(feature).handler({ world });
    expect(log).toEqual(["orders down", "printer down", "till down"]);
  });

  it("disposes what init() opened when init() fails", async () => {
    const log: string[] = [];
    class Door {
      async init() { throw new Error("jammed"); }
      dispose() { log.push("door closed"); }
    }
    const root = defineSuite({ fixtures: () => ({ door: provide(Door) }) } as never);
    root.Given("a door", ({ app }: any) => void app.door);
    const feature = build(root);
    const world = {};
    const error = await failure(() => feature.steps[0]?.handler(world));
    expect(error.code).toBe("AM2515");
    expect(error.message).toContain("jammed");
    await endScenario(feature).handler({ world });
    expect(log).toEqual(["door closed"]);
  });

  it("takes the scope from the class: a worker class is built once and ends with the worker", async () => {
    let built = 0;
    const log: string[] = [];
    class Pool {
      static scope = "worker" as const;
      readonly id = (built += 1);
      dispose() { log.push("pool closed"); }
    }
    const root = defineSuite({ fixtures: () => ({ pool: provide(Pool) }) } as never);
    const seen: number[] = [];
    root.Given("a pool", ({ app }: any) => { seen.push(app.pool.id); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen).toEqual([1, 1]);
    expect(log).toEqual([]);
    await endCurrentEpoch();
    expect(log).toEqual(["pool closed"]);
  });

  it("takes deps and scope from the options, which win over the class's statics", async () => {
    class Till {
      static scope = "worker" as const;
    }
    class Orders {
      static deps = [] as const;
      constructor(readonly till?: Till) {}
    }
    const root = defineSuite({
      fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders, { deps: [Till], scope: "worker" }) }),
    } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen[0]).toBe(seen[1]);
    expect(seen[0].till).toBeInstanceOf(Till);
  });

  it("finds the class again after the name is overridden below: the token follows the name", async () => {
    class Till {
      constructor(readonly tag = "own") {}
    }
    class Orders {
      static deps = [Till] as const;
      constructor(readonly till: Till) {}
    }
    const root = defineSuite({ fixtures: () => ({ till: provide(Till) }) } as never);
    const child = root.group("child", {
      fixtures: ({ layers, override }: any) =>
        layers({ till: override(() => new Till("overridden")) }, { orders: provide(Orders) }),
    } as never);
    const seen: any[] = [];
    child.Given("an order", ({ app }: any) => { seen.push(app.orders.till.tag); });
    await build(child).steps[0]?.handler({});
    expect(seen).toEqual(["overridden"]);
  });

  it("refuses at declaration a dep nothing provides, naming the class and the dep", () => {
    class Till {}
    class Orders {
      static deps = [Till] as const;
      constructor(readonly till: Till) {}
    }
    expect(() => defineSuite({ fixtures: () => ({ orders: provide(Orders) }) } as never)).toThrow(/Orders.*Till/s);
    try {
      defineSuite({ fixtures: () => ({ orders: provide(Orders) }) } as never);
    } catch (error) {
      expect((error as SuiteTreeError).code).toBe("AM2514");
    }
  });

  it("refuses a dep that sits in the same layer, and says to move it up", () => {
    class Till {}
    class Orders {
      static deps = [Till] as const;
      constructor(readonly till: Till) {}
    }
    expect(() => defineSuite({ fixtures: () => ({ till: provide(Till), orders: provide(Orders) }) } as never)).toThrow(/layer/);
  });

  it("refuses a named dep that is not a fixture or a world member", () => {
    class Orders {
      static deps = [token("nothing")] as const;
      constructor(readonly nothing: unknown) {}
    }
    expect(() => defineSuite({ fixtures: () => ({ orders: provide(Orders) }) } as never)).toThrow(/nothing/);
  });

  it("refuses a class at run scope, as every run fixture that is not data (AM2535)", async () => {
    class Config {
      static scope = "run" as const;
      port = 1;
    }
    const root = defineSuite({ fixtures: () => ({ config: provide(Config as never) }) } as never);
    root.Given("a config", ({ app }: any) => void app.config);
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2535");
  });

  it("is still the scope rule's: a worker class cannot read a scenario fixture", async () => {
    class Till {}
    class Pool {
      static scope = "worker" as const;
      static deps = [Till] as const;
      constructor(readonly till: Till) {}
    }
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { pool: provide(Pool) }) } as never);
    root.Given("a pool", ({ app }: any) => void app.pool);
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2513");
  });
});

describe("tokens", () => {
  it("name a fixture by the node as a type, or by a written type: the same dep", async () => {
    class Till {}
    class Orders {
      static deps = [(named as any)()("till"), writtenToken<Till>("till")] as const;
      constructor(readonly one: Till, readonly two: Till) {}
    }
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders as never) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    await build(root).steps[0]?.handler({});
    expect(seen[0].one).toBe(seen[0].two);
  });

  it("refuse a name that is not a name", () => {
    expect(() => named({} as never, "" as never)).toThrow(/name of a fixture/);
    expect(() => writtenToken<number>(1 as never)).toThrow(/name of a fixture/);
  });
});

describe("provideFrom(factory, { deps })", () => {
  it("is the hand-written factory with declared deps, sync or async, in the same graph as the classes", async () => {
    class Till {
      readonly open = true;
    }
    const root = defineSuite({
      fixtures: ({ layers }: any) =>
        layers(
          { till: provide(Till) },
          { receipts: provideFrom(async (till: Till) => ({ till, header: await Promise.resolve("RECEIPT") }), { deps: [Till] }) }
        ),
    } as never);
    const seen: any[] = [];
    root.Given("a receipt", ({ app }: any) => { seen.push(app.receipts); });
    await build(root).steps[0]?.handler({});
    expect(seen[0].header).toBe("RECEIPT");
    expect(seen[0].till).toBeInstanceOf(Till);
  });

  it("takes a scope, and a run factory returns data", async () => {
    const root = defineSuite({ fixtures: () => ({ cfg: provideFrom(() => ({ port: 1 }), { scope: "run" }) }) } as never);
    const seen: any[] = [];
    root.Given("a cfg", ({ app }: any) => { seen.push(app.cfg); });
    await build(root).steps[0]?.handler({});
    expect(seen).toEqual([{ port: 1 }]);
  });
});

describe("what provide(...) refuses when it is called", () => {
  it("a non-class", () => {
    expect(() => provide(1 as never)).toThrow(/class/);
  });
  it("a dep that is neither a class nor a named token", () => {
    expect(() => provide(class {}, { deps: [1] as never })).toThrow(/dep/);
  });
  it("an unknown option", () => {
    expect(() => provide(class {}, { scop: "worker" } as never)).toThrow(/scop/);
  });
});
