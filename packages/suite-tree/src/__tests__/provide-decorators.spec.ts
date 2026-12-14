/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, getRegistry, inject, injectable, named, provide, readNode, resetRegistry } from "../index";
import type { NamedToken } from "../index";
import type { NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";

/**
 * The decorators are sugar over `static deps` and `static scope` (D-177): `@injectable({ deps, scope })` records what the class
 * says, `provide(Class)` reads it, and `@inject(dep) accessor` is a dep read from a field. These cases need a compiler that
 * does standard decorators, and this package's own test compiler (esbuild under Vitest 1.4) does not, so a decorator is applied
 * here the way a standard-decorators compiler applies it: `decorator(target, context)`. The example project compiles real ones where
 * it can, and the how-to says which runners do.
 */
const decorate = <C extends new (...args: any[]) => unknown>(ctor: C, decorator: (target: C, context: { kind: "class" }) => void): C => {
  decorator(ctor, { kind: "class" });
  return ctor;
};
/** What a standard compiler does for `@inject(dep) accessor field`: the decorator runs once for the class, `init` for every instance. */
const accessorInit = (decorator: (target: unknown, context: { kind: "accessor" }) => { init: () => unknown }): (() => unknown) =>
  decorator(undefined, { kind: "accessor" }).init;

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
  it("reads a dep from a field as the constructor runs, and the dep is built first", async () => {
    const log: string[] = [];
    class Till {
      constructor() { log.push("till"); }
    }
    const init = accessorInit(inject(Till) as never);
    class Orders {
      till: unknown = init();
      constructor() { log.push(`orders with ${this.till instanceof Till}`); }
    }
    decorate(Orders, injectable() as never);
    const root = defineSuite({ fixtures: ({ layers }: any) => layers({ till: provide(Till) }, { orders: provide(Orders) }) } as never);
    const seen: any[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders); });
    await build(root).steps[0]?.handler({});
    expect(log).toEqual(["till", "orders with true"]);
    expect(seen[0].till).toBeInstanceOf(Till);
  });

  it("is unset under a plain new, so a unit test assigns it", () => {
    class Till {}
    const init = accessorInit(inject(Till) as never);
    class Orders {
      till: unknown = init();
    }
    decorate(Orders, injectable() as never);
    const orders = new Orders();
    expect(orders.till).toBeUndefined();
  });
});
