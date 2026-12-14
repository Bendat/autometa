/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { defineSuite, getRegistry, inject, injectable, named, provide, readNode, resetRegistry } from "../index";
import type { NamedToken } from "../index";
import type { NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import { providerOf } from "../provide";

/**
 * The decorators are sugar over `static deps` and `static scope` (D-177): `@injectable({ deps, scope })` records what the class
 * says, `provide(Class)` reads it, and `@inject(dep) accessor` is a dep read from a field. These cases need a compiler that
 * does standard decorators, and this package's own test compiler (esbuild under Vitest 1.4) does not, so a decorator is applied
 * here the way a standard-decorators compiler applies it: `decorator(target, context)`. The example project compiles real ones where
 * it can, and the how-to says which runners do.
 */
const decorate = <C extends { prototype: unknown }>(ctor: C, decorator: (target: C, context: { kind: "class" }) => void): C => {
  decorator(ctor, { kind: "class" });
  return ctor;
};
/**
 * What a standard compiler does for `@inject(dep) accessor field`: the decorator runs once for the class, with the field's own
 * storage as its target, and what it returns is the accessor the class gets. Here the accessor is defined on the prototype.
 */
const applyAccessor = <C extends { prototype: unknown }>(ctor: C, field: string, decorator: (target: unknown, context: { kind: "accessor" }) => { get?: () => unknown; set?: (value: unknown) => void }): C => {
  const own = new WeakMap<object, unknown>();
  const target = { get(this: object) { return own.get(this); }, set(this: object, value: unknown) { own.set(this, value); } };
  const result = decorator(target, { kind: "accessor" });
  Object.defineProperty(ctor.prototype, field, {
    configurable: true,
    get: result.get ?? target.get,
    set: result.set ?? target.set,
  });
  return ctor;
};

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const build = (node: unknown): { steps: { handler: (world: unknown) => unknown }[] } => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as never,
  }) as never;
};
const token = <T = unknown>(name: string): NamedToken<string, T> => named({} as never, name as never) as unknown as NamedToken<string, T>;

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("@injectable({ deps, scope })", () => {
  it("is the decorator form of static deps: the same fixture", async () => {
    class Till {}
    class Orders {
      constructor(readonly till: Till, readonly label: string) {}
    }
    decorate(Orders, injectable({ deps: [Till, token<string>("label")] }) as never);
    const root = defineSuite({
      fixtures: ({ layers, fixture }: any) => layers({ label: fixture(() => "corner"), till: provide(Till) }, { orders: provide(Orders as never) }),
    } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    await build(root).steps[0]?.handler({});
    expect(seen[0]).toBeInstanceOf(Orders);
    expect(seen[0].till).toBeInstanceOf(Till);
    expect(seen[0].label).toBe("corner");
  });

  it("carries a scope", async () => {
    let built = 0;
    class Pool {
      readonly id = (built += 1);
    }
    decorate(Pool, injectable({ scope: "worker" }) as never);
    const root = defineSuite({ fixtures: () => ({ pool: provide(Pool) }) } as never);
    const seen: number[] = [];
    root.Given("a pool", ({ app }: any) => { seen.push(app.pool.id); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen).toEqual([1, 1]);
  });

  it("is refused, clearly, by a compiler that does not call it the standard way", () => {
    class Orders {}
    expect(() => (injectable() as any)(Orders)).toThrow(/standard \(TC39\) decorators/);
    expect(() => (inject(Orders) as any)(undefined)).toThrow(/standard \(TC39\) decorators/);
  });

  it("refuses a dep that is not a class or a token, as an undefined import is", () => {
    expect(() => injectable({ deps: [undefined as never] })(class {} as never, { kind: "class" } as never)).toThrow(/circular import/);
  });
});

describe("@inject(dep) accessor", () => {
  it("is given the dep once the instance is built, and the dep is built first", async () => {
    const log: string[] = [];
    class Till {
      constructor() { log.push("till"); }
    }
    class Orders {
      declare till: unknown;
      constructor() { log.push("orders"); }
    }
    applyAccessor(Orders, "till", inject(Till) as never);
    decorate(Orders, injectable() as never);
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    await build(root).steps[0]?.handler({});
    expect(log).toEqual(["till", "orders"]);
    expect(seen[0].till).toBeInstanceOf(Till);
  });

  it("is given the dep through an async create that awaits before it calls new", async () => {
    class Till {}
    class Orders {
      declare till: unknown;
      static async create(): Promise<Orders> {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Orders();
      }
      private constructor() { void 0; }
    }
    applyAccessor(Orders, "till", inject(Till) as never);
    decorate(Orders, injectable() as never);
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders as never) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push([app.orders, app.till]); });
    await build(root).steps[0]?.handler({});
    expect(seen[0][0].till).toBeInstanceOf(Till);
    expect(seen[0][0].till).toBe(seen[0][1]);
  });

  it("keeps two creations in flight at once apart: each instance has its own scenario's dep", async () => {
    let tills = 0;
    class Till {
      readonly id = (tills += 1);
    }
    class Orders {
      declare till: Till;
      static async create(): Promise<Orders> {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return new Orders();
      }
      private constructor() { void 0; }
    }
    applyAccessor(Orders, "till", inject(Till) as never);
    decorate(Orders, injectable() as never);
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders as never) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push([app.orders, app.till]); });
    const first = build(root);
    const second = build(root);
    await Promise.all([first.steps[0]?.handler({}), second.steps[0]?.handler({})]);
    expect(seen).toHaveLength(2);
    for (const [orders, till] of seen) {
      expect(orders.till).toBe(till);
    }
    expect(seen[0][1]).not.toBe(seen[1][1]);
  });

  it("is unset under a plain new, so a unit test assigns it, and what it assigns is what it reads", () => {
    class Till {}
    class Orders {
      declare till: unknown;
    }
    applyAccessor(Orders, "till", inject(Till) as never);
    decorate(Orders, injectable() as never);
    const orders = new Orders();
    expect(orders.till).toBeUndefined();
    const till = new Till();
    orders.till = till;
    expect(orders.till).toBe(till);
  });
});

describe("a subclass of a decorated class", () => {
  it("inherits the deps and the scope of an @injectable base, as it inherits static deps and static scope", async () => {
    let built = 0;
    class Till {
      static scope = "worker" as const;
    }
    class Base {
      readonly id = (built += 1);
      constructor(readonly till: Till) {}
    }
    decorate(Base, injectable({ deps: [Till], scope: "worker" }) as never);
    class Branch extends Base {}
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { branch: provide(Branch as never) }) } as never);
    const seen: any[] = [];
    root.Given("a branch", ({ app }: any) => { seen.push(app.branch); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen[0]).toBeInstanceOf(Branch);
    expect(seen[0].till).toBeInstanceOf(Till);
    expect(seen[0]).toBe(seen[1]);
    expect(((provide(Branch as never) as any).scope)).toBe("worker");
  });

  it("takes its own declaration over the base's: the nearest one wins", () => {
    class Till {}
    class Mug {}
    class Base {
      constructor(readonly till: Till) {}
    }
    decorate(Base, injectable({ deps: [Till], scope: "worker" }) as never);
    class Branch extends Base {
      constructor(readonly mug: Mug) {
        super(undefined as never);
      }
    }
    decorate(Branch, injectable({ deps: [Mug] }) as never);
    const fixture = provide(Branch as never) as any;
    expect(providerOf(fixture)?.deps).toEqual([Mug]);
    expect(fixture.scope).toBe("worker");
  });

  it("keeps the @inject accessors of its base, and adds its own, when it is @injectable() itself", async () => {
    class Till {}
    class Mug {}
    class Base {
      declare till: unknown;
    }
    applyAccessor(Base, "till", inject(Till) as never);
    decorate(Base, injectable() as never);
    class Branch extends Base {
      declare mug: unknown;
    }
    applyAccessor(Branch, "mug", inject(Mug) as never);
    decorate(Branch, injectable() as never);
    const root = defineSuite({
      fixtures: ({ layers }: any) => layers({ till: provide(Till), mug: provide(Mug) }, { branch: provide(Branch as never) }),
    } as never);
    const seen: any[] = [];
    root.Given("a branch", ({ app }: any) => { seen.push(app.branch); });
    await build(root).steps[0]?.handler({});
    expect(seen[0].till).toBeInstanceOf(Till);
    expect(seen[0].mug).toBeInstanceOf(Mug);
  });

  it("is given the accessors of a decorated base even when it has no decorator of its own", async () => {
    class Till {}
    class Base {
      declare till: unknown;
    }
    applyAccessor(Base, "till", inject(Till) as never);
    decorate(Base, injectable() as never);
    class Branch extends Base {}
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { branch: provide(Branch as never) }) } as never);
    const seen: any[] = [];
    root.Given("a branch", ({ app }: any) => { seen.push(app.branch); });
    await build(root).steps[0]?.handler({});
    expect(seen[0].till).toBeInstanceOf(Till);
  });
});

describe("two copies of the package", () => {
  it("share what a decorator says: a class decorated through one copy is provided, with its deps and scope, by another", async () => {
    vi.resetModules();
    const first = { decorators: await import("../decorators"), provide: await import("../provide") };
    vi.resetModules();
    const second = { decorators: await import("../decorators"), provide: await import("../provide") };
    expect(second.provide.provide).not.toBe(first.provide.provide);
    class Till {}
    class Orders {
      constructor(readonly till: Till) {}
    }
    decorate(Orders, first.decorators.injectable({ deps: [Till], scope: "worker" }) as never);
    const fixture = second.provide.provide(Orders as never) as any;
    expect(second.provide.providerOf(fixture)?.deps).toEqual([Till]);
    expect(second.provide.providerOf(fixture)?.arity).toBe(1);
    expect(fixture.scope).toBe("worker");
  });

  it("share the accessors: a field decorated in one copy is given its dep by the other", async () => {
    vi.resetModules();
    const first = { decorators: await import("../decorators"), provide: await import("../provide") };
    vi.resetModules();
    const second = { decorators: await import("../decorators"), provide: await import("../provide") };
    class Till {}
    class Orders {
      declare till: unknown;
    }
    applyAccessor(Orders, "till", first.decorators.inject(Till) as never);
    decorate(Orders, second.decorators.injectable() as never);
    const provider = second.provide.providerOf(second.provide.provide(Orders as never));
    expect(provider?.deps).toEqual([Till]);
    const till = new Till();
    const orders = await (provider?.build([till], { cleanup: { add: () => undefined } } as never) as Promise<Orders> | Orders);
    expect(orders.till).toBe(till);
  });
});
