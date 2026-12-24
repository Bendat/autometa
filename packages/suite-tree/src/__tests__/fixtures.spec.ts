import { beforeEach, describe, expect, it } from "vitest";

import { layers } from "../fixtures";
import { SuiteTreeError, defineSuite, fixture, getRegistry, override, packageFixture, readNode, resetRegistry } from "../index";
import type { FixtureRecord, HookRegistration } from "../index";

beforeEach(() => resetRegistry());

function failure(run: () => unknown): SuiteTreeError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the call to throw");
}

/** A declaration the types refuse: these tests are about what the run time does when TypeScript was not there to say so. */
const unchecked = (def: { fixtures(kit: any): unknown }): never => def as never; // eslint-disable-line @typescript-eslint/no-explicit-any

const recordsOf = (node: unknown): readonly FixtureRecord[] => (readNode(node) as { own: { fixtures: readonly FixtureRecord[] } }).own.fixtures;

describe("the fixtures slot", () => {
  it("is a method that receives the helpers, and a plain factory is per scenario under app", () => {
    const root = defineSuite({
      fixtures({ fixture: scoped }) {
        return {
          till: () => ({ open: true }),
          clock: scoped(() => new Date(0), { scope: "run" }),
          db: scoped(() => ({ url: "memory" }), { scope: "worker" }),
          warm: scoped(() => 1, { scope: "feature" }),
        };
      },
    });
    expect(root.decl.own.fixtures).toEqual({
      till: { space: "app", scope: "scenario", override: false, layer: 0 },
      clock: { space: "app", scope: "run", override: false, layer: 0 },
      db: { space: "app", scope: "worker", override: false, layer: 0 },
      warm: { space: "app", scope: "feature", override: false, layer: 0 },
    });
  });

  it("keeps the declaration to names and flags, frozen", () => {
    const root = defineSuite({ fixtures() { return { till: () => 1 }; } });
    expect(Object.isFrozen(root.decl.own.fixtures)).toBe(true);
    expect(JSON.stringify(root.decl.own.fixtures)).not.toContain("function");
  });

  it("does not call a factory: declaring creates nothing", () => {
    let calls = 0;
    defineSuite({ fixtures() { return { till: () => { calls += 1; return 1; } }; } });
    expect(calls).toBe(0);
  });

  it("must be a method: an object is AM2502, and says why", () => {
    const error = failure(() => defineSuite({ fixtures: { till: () => 1 } } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain("is a method, not an object");
  });

  it("rejects an entry that is not a factory, with the name", () => {
    const error = failure(() => defineSuite({ fixtures() { return { till: 5 }; } } as never));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('"till" is not a fixture');
  });

  it("rejects a method that returns something that is not fixtures", () => {
    expect(failure(() => defineSuite({ fixtures() { return 5; } } as never)).code).toBe("AM2502");
    expect(failure(() => defineSuite({ fixtures() { return [{ a: () => 1 }]; } } as never)).code).toBe("AM2502");
  });

  it("makes package fixtures sit at the top, and an override of one stay there (D-74)", () => {
    const root = defineSuite({ fixtures({ packageFixture: pkg }) { return { http: pkg(() => ({ base: "/" })) }; } });
    const shop = root.group("shop", { fixtures({ override: replace }) { return { http: replace(({ http }) => ({ ...http, base: "/shop" })) }; } });
    expect(root.decl.own.fixtures["http"]).toMatchObject({ space: "top", scope: "scenario", override: false });
    expect(shop.decl.own.fixtures["http"]).toMatchObject({ space: "top", scope: "scenario", override: true });
    expect(readNode(shop)?.fixtures.top.get("http")?.node).toBe("shop");
    expect(readNode(shop)?.fixtures.app.size).toBe(0);
  });

  it("works with the module-level helpers too", () => {
    const root = defineSuite({ fixtures() { return { http: packageFixture(() => 1), db: fixture(() => 2, { scope: "worker" }) }; } });
    expect(root.decl.own.fixtures["http"]?.space).toBe("top");
    expect(root.decl.own.fixtures["db"]?.scope).toBe("worker");
  });

  it("validates fixture(...), packageFixture(...) and override(...): a factory, and a known scope", () => {
    expect(failure(() => fixture(5 as never)).code).toBe("AM2502");
    expect(failure(() => packageFixture("x" as never)).code).toBe("AM2502");
    expect(failure(() => override(null as never)).code).toBe("AM2502");
    expect(failure(() => fixture(() => 1, { scope: "global" as never })).message).toContain("run, worker, vu, feature, scenario");
    expect(failure(() => fixture(() => 1, {} as never)).code).toBe("AM2502");
  });
});

describe("a node's fixtures against what it inherits", () => {
  const base = () =>
    defineSuite({
      fixtures({ fixture: scoped }) {
        return { db: scoped(() => 1, { scope: "worker" }), clock: scoped(() => 2, { scope: "run" }) };
      },
    });

  it("lets a child add names, and siblings reuse one", () => {
    const root = base();
    const a = root.group("a", { fixtures() { return { orders: () => 1 }; } });
    const b = root.group("b", { fixtures() { return { orders: () => "other" }; } });
    expect(readNode(a)?.fixtures.app.get("orders")).not.toBe(readNode(b)?.fixtures.app.get("orders"));
    expect([...(readNode(a)?.fixtures.app.keys() ?? [])]).toEqual(["db", "clock", "orders"]);
  });

  it("refuses to redeclare an inherited name without override(...): AM2511 names the owner", () => {
    const root = base();
    const error = failure(() => root.group("a", unchecked({ fixtures() { return { db: () => 2 }; } })));
    expect(error.code).toBe("AM2511");
    expect(error.message).toContain('"db" is inherited from "root"');
    expect(error.message).toContain("override(...)");
  });

  it("refuses an override with nothing to replace", () => {
    const root = base();
    const error = failure(() => root.group("a", unchecked({ fixtures({ override: replace }) { return { nothing: replace(() => 1) }; } })));
    expect(error.code).toBe("AM2511");
    expect(error.message).toContain("nothing is inherited under that name");
  });

  it("gives an override the inherited scope, and lets it widen one", () => {
    const root = base();
    const kept = root.group("kept", { fixtures({ override: replace }) { return { db: replace(() => 3) }; } });
    const widened = root.group("widened", { fixtures({ override: replace }) { return { db: replace(() => 3, { scope: "run" }) }; } });
    expect(kept.decl.own.fixtures["db"]).toMatchObject({ scope: "worker", override: true });
    expect(widened.decl.own.fixtures["db"]).toMatchObject({ scope: "run", override: true });
    expect(readNode(widened)?.fixtures.app.get("db")?.replaces).toBe(readNode(root)?.fixtures.app.get("db"));
  });

  it("never narrows a scope: AM2512 says what was inherited and what was named", () => {
    const root = base();
    const error = failure(() => root.group("a", unchecked({ fixtures({ override: replace }) { return { db: replace(() => 3, { scope: "scenario" }) }; } })));
    expect(error.code).toBe("AM2512");
    expect(error.message).toContain('"db" names the scenario scope');
    expect(error.message).toContain("worker-scoped");
    expect(failure(() => root.group("b", unchecked({ fixtures({ override: replace }) { return { clock: replace(() => 3, { scope: "feature" }) }; } }))).code).toBe("AM2512");
    expect(() => root.group("c", { fixtures({ override: replace }) { return { db: replace(() => 3, { scope: "worker" }) }; } })).not.toThrow();
  });

  it("refuses the names of the world's built-ins", () => {
    for (const name of ["env", "app", "state", "log", "ensure", "cleanup", "table", "feature", "rule", "scenario", "step"]) {
      const error = failure(() => defineSuite(unchecked({ fixtures() { return { [name]: () => 1 }; } })));
      expect(error.code).toBe("AM2511");
      expect(error.message).toContain("built-in name of the world");
    }
  });

  it("records a name that is also a package fixture's as one name, under either space", () => {
    const root = defineSuite({ fixtures({ packageFixture: pkg }) { return { http: pkg(() => 1) }; } });
    const error = failure(() => root.group("a", unchecked({ fixtures() { return { http: () => 2 }; } })));
    expect(error.code).toBe("AM2511");
  });
});

describe("layers", () => {
  it("record each fixture's layer, and give a layer the fixtures above it", () => {
    const root = defineSuite({ fixtures({ fixture: scoped }) { return { http: packageFixture(() => 1), db: scoped(() => 2, { scope: "worker" }) }; } });
    const shop = root.group("shop", {
      fixtures({ layers: stacked, override: replace }) {
        return stacked(
          { http: replace(() => 3) },
          { orders: ({ http }: { http: number }) => http, audit: () => 4 },
          { summary: () => 5 }
        );
      },
    });
    expect(shop.decl.own.fixtures["http"]?.layer).toBe(0);
    expect(shop.decl.own.fixtures["orders"]?.layer).toBe(1);
    expect(shop.decl.own.fixtures["summary"]?.layer).toBe(2);
    const records = recordsOf(shop);
    const orders = records.find((record) => record.name === "orders") as FixtureRecord;
    // the factory's view is the node's inherited fixtures with layer 0 in place: the overridden http
    expect(orders.view.top.get("http")).toBe(records.find((record) => record.name === "http"));
    expect(orders.view.app.has("audit")).toBe(false);
    expect(orders.view.app.has("db")).toBe(true);
    // what the layer cannot read, and is told so: its own layer and the ones below
    expect([...orders.later].map(([name, later]) => [name, later.layer])).toEqual([["orders", 1], ["audit", 1], ["summary", 2]]);
    const http = records.find((record) => record.name === "http") as FixtureRecord;
    expect(http.later.has("http")).toBe(false);
  });

  it("is the same as one object when there is one layer", () => {
    const one = defineSuite({ fixtures({ layers: stacked }) { return stacked({ a: () => 1 }); } });
    const plain = defineSuite({ fixtures() { return { a: () => 1 }; } });
    expect(one.decl.own.fixtures).toEqual(plain.decl.own.fixtures);
  });

  it("refuse the same name in two layers: AM2511 names both layers", () => {
    const error = failure(() => defineSuite(unchecked({ fixtures({ layers: stacked }) { return stacked({ one: () => 1 }, { one: () => 2 }); } })));
    expect(error.code).toBe("AM2511");
    expect(error.message).toContain("layers 1 and 2");
  });

  it("refuse to override, in a later layer, a fixture an earlier layer declared", () => {
    const error = failure(() =>
      defineSuite(unchecked({ fixtures({ layers: stacked, override: replace }) { return stacked({ one: () => 1 }, { one: replace(() => 2) }); } }))
    );
    expect(error.code).toBe("AM2511");
    expect(error.message).toContain("nothing is inherited under that name");
    expect(error.message).toContain("not one of its own layers");
  });

  it("take one to four layers, each an object", () => {
    expect(failure(() => (layers as (...all: unknown[]) => unknown)()).code).toBe("AM2502");
    expect(failure(() => (layers as (...all: unknown[]) => unknown)({}, {}, {}, {}, {})).message).toContain("one to 4 objects");
    expect(failure(() => layers(5 as never)).message).toContain("layer 1 must be an object");
    expect(() => layers({}, {}, {}, {})).not.toThrow();
  });

  it("copy what they are given: a later change to an object does not reach the node", () => {
    const first: Record<string, () => number> = { a: () => 1 };
    const root = defineSuite({ fixtures({ layers: stacked }) { return stacked(first); } });
    first["b"] = () => 2;
    expect(Object.keys(root.decl.own.fixtures)).toEqual(["a"]);
  });
});

describe("the narrower reads of a fixture and a process hook (D-99)", () => {
  it("records a narrower fixture its factory's text names, and not a wider one", () => {
    const root = defineSuite({
      fixtures({ fixture: scoped }) {
        return { till: () => "till", clock: scoped(() => 0, { scope: "run" }) };
      },
    });
    const shop = root.group(
      "shop",
      unchecked({
        fixtures({ fixture: scoped }: { fixture: (factory: unknown, options: { scope: string }) => unknown }) {
          return {
            menu: scoped(({ app }: { app: { till: string } }) => "menu of " + app.till, { scope: "worker" }),
            stamp: scoped(({ app }: { app: { clock: number } }) => app.clock, { scope: "worker" }),
          };
        },
      })
    );
    expect(recordsOf(shop).find((record) => record.name === "menu")?.readsNarrower).toEqual([
      { fixture: "till", fixtureScope: "scenario", readerScope: "worker", reader: "menu" },
    ]);
    expect(recordsOf(shop).find((record) => record.name === "stamp")?.readsNarrower).toEqual([]);
  });

  it("records a narrower fixture a process hook's text names, at the hook's scope, and only for the process hooks", () => {
    const root = defineSuite({
      fixtures({ fixture: scoped }) {
        return { till: () => "till", clock: scoped(() => 0, { scope: "run" }) };
      },
    });
    const onRun = root.BeforeRun as unknown as (handler: (world: { app: { till: string; clock: number } }) => unknown) => void;
    const onAll = root.BeforeAll as unknown as (handler: (world: { app: { till: string } }) => unknown) => void;
    const onFeature = root.BeforeFeature as unknown as (handler: (world: { app: { till: string } }) => unknown) => void;
    onRun(({ app }) => app.till);
    onRun(({ app }) => app.clock);
    onAll(({ app }) => app.till);
    onFeature(({ app }) => app.till);

    const hooks = getRegistry().registrations.filter((registration): registration is HookRegistration => registration.kind === "hook");
    expect(hooks.map((hook) => [hook.hook, hook.readsNarrower])).toEqual([
      ["BeforeRun", [{ fixture: "till", fixtureScope: "scenario", readerScope: "run", reader: "BeforeRun" }]],
      ["BeforeRun", []],
      ["BeforeAll", [{ fixture: "till", fixtureScope: "scenario", readerScope: "worker", reader: "BeforeAll" }]],
      ["BeforeFeature", []],
    ]);
  });
});
