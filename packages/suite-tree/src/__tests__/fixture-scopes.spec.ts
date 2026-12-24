import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScopeStore, fixtureSurface, namedFixtures, prepare, readFixture, wordsIn } from "../fixture-scopes";
import type { FixtureContext, Reader, Teardown } from "../fixture-scopes";
import { SuiteTreeError, defineSuite, readNode, resetRegistry } from "../index";
import type { AnyNode, FixtureRecord } from "../index";
import type { RuntimeScope } from "../types";

beforeEach(() => resetRegistry());
afterEach(() => clearSecrets());

/* eslint-disable @typescript-eslint/no-explicit-any */
// These tests are about what runs, so the declarations are loosely typed here: the type claims are in type-tests/.
const suite = (fixtures: (kit: any) => unknown): AnyNode => defineSuite({ fixtures } as never);
const child = (parent: AnyNode, name: string, fixtures: (kit: any) => unknown): AnyNode =>
  (parent as unknown as { group(name: string, def: never): AnyNode }).group(name, { fixtures } as never);
/* eslint-enable @typescript-eslint/no-explicit-any */

type Stores = Record<RuntimeScope, ScopeStore>;
const storesOf = (names: Partial<Record<RuntimeScope, string>> = {}): Stores => ({
  run: new ScopeStore("run", names.run ?? "the run"),
  worker: new ScopeStore("worker", names.worker ?? "the worker"),
  vu: new ScopeStore("vu", names.vu ?? "the virtual user"),
  feature: new ScopeStore("feature", names.feature ?? "the feature"),
  scenario: new ScopeStore("scenario", names.scenario ?? "the scenario"),
});

/** A context over `stores`, and the world a factory gets: its fixtures, and a `cleanup` of its own scope. */
const contextOf = (stores: Stores): FixtureContext => ({
  store: (scope) => stores[scope],
  world: (_record, surface, cleanup, signal) => {
    const world: Record<string, unknown> = { app: surface.app, cleanup, signal };
    for (const name of Object.getOwnPropertyNames(surface.top)) {
      Object.defineProperty(world, name, { get: () => (surface.top as Record<string, unknown>)[name] });
    }
    return world;
  },
});

const viewOf = (node: AnyNode) => {
  const meta = readNode(node);
  if (meta === undefined) {
    throw new Error("not a node");
  }
  return meta.fixtures;
};

const stepReader = (node: string): Reader => ({ label: `a step of "${node}"`, scope: "scenario" });

/** `world.app` and the top fixtures of `node`, as a step reads them. */
const stepWorld = (node: AnyNode, stores: Stores) => {
  const surface = fixtureSurface(contextOf(stores), viewOf(node), stepReader(node.path));
  return { app: surface.app as Record<string, any>, top: surface.top as Record<string, any> };
};

function failure(run: () => unknown): SuiteTreeError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the call to throw");
}

describe("creation", () => {
  it("is lazy: a factory runs on the first read, once per scope, and its value is shared", () => {
    const calls: string[] = [];
    const root = suite(() => { return { till: () => { calls.push("till"); return { id: calls.length }; } }; });
    const world = stepWorld(root, storesOf());
    expect(calls).toEqual([]);
    const first = world.app["till"];
    expect(world.app["till"]).toBe(first);
    expect(calls).toEqual(["till"]);
  });

  it("gives each scenario its own scenario-scoped instance, and every scenario the one worker instance", () => {
    let scenarios = 0;
    let workers = 0;
    const root = suite(({ fixture }) => {
        return { till: () => ({ n: (scenarios += 1) }), db: fixture(() => ({ n: (workers += 1) }), { scope: "worker" }) };
      });
    const worker = new ScopeStore("worker", "the worker");
    const one = stepWorld(root, { ...storesOf(), worker });
    const two = stepWorld(root, { ...storesOf(), worker });
    expect(one.app["till"]).not.toBe(two.app["till"]);
    expect(one.app["db"]).toBe(two.app["db"]);
    expect([scenarios, workers]).toEqual([2, 1]);
  });

  it("puts package fixtures at the top, and an app fixture of a later layer reads them", () => {
    const root = suite(({ packageFixture, layers }) => {
        return layers(
          { http: packageFixture(() => ({ base: "/api" })) },
          { client: ({ http }: { http: { base: string } }) => `client of ${http.base}` }
        );
      });
    const world = stepWorld(root, storesOf());
    expect(world.top["http"]).toEqual({ base: "/api" });
    expect(world.app["client"]).toBe("client of /api");
    expect(world.app["http"]).toBeUndefined();
  });

  it("is not enumerable: spreading or printing a world builds nothing", () => {
    let calls = 0;
    const root = suite(() => { return { till: () => (calls += 1) }; });
    const world = stepWorld(root, storesOf());
    expect(Object.keys(world.app)).toEqual([]);
    expect({ ...world.app }).toEqual({});
    expect(JSON.stringify(world.app)).toBe("{}");
    expect(calls).toBe(0);
  });

  it("reads a fixture a name like constructor or toString declares, not Object.prototype's", () => {
    const root = suite(() => { return { constructor: () => "mine", toString: () => "also mine" }; });
    const world = stepWorld(root, storesOf());
    expect(world.app["constructor"]).toBe("mine");
    expect(world.app["toString"]).toBe("also mine");
  });

  it("keeps a failure: the factory runs once, AM2515 names the fixture and keeps the cause", () => {
    let calls = 0;
    const cause = new Error("connection refused");
    const root = suite(({ fixture }) => { return { db: fixture(() => { calls += 1; throw cause; }, { scope: "worker" }) }; });
    const world = stepWorld(root, storesOf());
    const error = failure(() => world.app["db"]);
    expect(error.code).toBe("AM2515");
    expect(error.message).toContain('worker-scoped fixture "db" (declared on "root") could not be created: connection refused');
    expect((error as { cause?: unknown }).cause).toBe(cause);
    expect(failure(() => world.app["db"])).toBe(error);
    expect(calls).toBe(1);
  });
});

describe("what a factory reads: the fixtures visible where it is declared", () => {
  it("sees the inherited fixture under an override's own name, and a later layer sees the override", () => {
    const root = suite(({ packageFixture }) => { return { http: packageFixture(() => ({ base: "/" })) }; });
    const shop = child(root, "shop", ({ layers, override }) => {
        return layers(
          { http: override(({ http }: { http: { base: string } }) => ({ base: `${http.base}shop` })) },
          { orders: ({ http }: { http: { base: string } }) => `orders at ${http.base}` }
        );
      });
    const world = stepWorld(shop, storesOf());
    expect(world.top["http"]).toEqual({ base: "/shop" });
    expect(world.app["orders"]).toBe("orders at /shop");
    // the root's own world still has the original, even in the same scope instance
    expect(stepWorld(root, storesOf()).top["http"]).toEqual({ base: "/" });
  });

  it("refuses a sibling that reads a name its own layer overrides, and names both and the fix (AM2518, D-85)", () => {
    const root = suite(({ packageFixture }) => { return { http: packageFixture(() => "root http") }; });
    const shop = child(root, "shop", ({ override }) => {
        return { http: override(() => "shop http"), orders: ({ http }: { http: string }) => http };
      });
    const error = failure(() => stepWorld(shop, storesOf()).app["orders"]);
    expect(error.code).toBe("AM2518");
    expect(error.message).toContain('the fixture "orders" reads the inherited fixture "http"');
    expect(error.message).toContain('overrides "http" beside it');
    expect(error.message).toContain("Move the fixture \"orders\" to a later layer");
    // Cached like any failure: every later read says the same.
    expect(failure(() => stepWorld(shop, storesOf()).app["orders"]).code).toBe("AM2518");
  });

  it("lets the override read the inherited fixture under its own name, which is what an override is for", () => {
    const root = suite(({ fixture }) => { return { http: fixture(() => "root http") }; });
    const shop = child(root, "shop", ({ override }) => {
        return { http: override(({ app }: { app: { http: string } }) => `${app.http} on /shop`) };
      });
    expect(stepWorld(shop, storesOf()).app["http"]).toBe("root http on /shop");
  });

  it("lets a later layer read the override, and a name its own layer does not override", () => {
    const root = suite(({ layers }) => {
        return layers({ http: () => "root http", token: () => "root token" }, { audit: ({ app }: { app: Record<string, string> }) => `${app["http"]} ${app["token"]}` });
      });
    const shop = child(root, "shop", ({ layers, override }) => {
        return layers(
          { http: override(({ app }: { app: { http: string } }) => `${app.http} on /shop`), note: ({ app }: { app: { token: string } }) => app.token },
          { orders: ({ app }: { app: Record<string, string> }) => `orders via ${app["http"]}` }
        );
      });
    const world = stepWorld(shop, storesOf());
    expect(world.app["orders"]).toBe("orders via root http on /shop");
    expect(world.app["note"]).toBe("root token");
  });

  it("keeps a parent's dependent on the parent's fixture: an override below does not change it", () => {
    const root = suite(({ layers }) => {
        return layers({ clock: () => "root clock" }, { stamp: ({ app }: { app: { clock: string } }) => `stamped by ${app.clock}` });
      });
    const shop = child(root, "shop", ({ override }) => { return { clock: override(() => "shop clock") }; });
    const world = stepWorld(shop, storesOf());
    expect(world.app["clock"]).toBe("shop clock");
    expect(world.app["stamp"]).toBe("stamped by root clock");
  });

  it("two nodes that override one name hold two instances", () => {
    const root = suite(({ fixture }) => { return { db: fixture(() => "root", { scope: "worker" }) }; });
    const a = child(root, "a", ({ override }) => { return { db: override(() => "a") }; });
    const b = child(root, "b", ({ override }) => { return { db: override(() => "b") }; });
    const stores = storesOf();
    expect([stepWorld(a, stores).app["db"], stepWorld(b, stores).app["db"], stepWorld(root, stores).app["db"]]).toEqual(["a", "b", "root"]);
  });

  it("tells a layer that reads its own layer or a later one, by name (AM2514)", () => {
    const root = suite(({ layers }) => {
        return layers(
          { early: ({ app }: { app: Record<string, unknown> }) => app["late"] },
          { late: () => 1, reader: ({ app }: { app: Record<string, unknown> }) => app["late"] }
        );
      });
    const world = stepWorld(root, storesOf());
    const early = failure(() => world.app["early"]);
    expect(early.code).toBe("AM2514");
    expect(early.message).toContain('the fixture "early" read the fixture "late"');
    expect(early.message).toContain("declares in layer 2");
    expect(failure(() => world.app["reader"]).code).toBe("AM2514");
    expect(world.app["late"]).toBe(1);
  });

  it("says a fixture cannot read itself", () => {
    const root = suite(() => { return { me: ({ app }: { app: Record<string, unknown> }) => app["me"] }; });
    const error = failure(() => stepWorld(root, storesOf()).app["me"]);
    expect(error.code).toBe("AM2514");
    expect(error.message).toContain('"me"');
  });

  it("reads a name that is declared nowhere as undefined, as an object does", () => {
    const root = suite(() => { return { seen: ({ app }: { app: Record<string, unknown> }) => app["typo"] }; });
    expect(stepWorld(root, storesOf()).app["seen"]).toBeUndefined();
  });
});

describe("scope (D-69, D-79, D-80)", () => {
  it("lets a fixture read fixtures of its own scope or a wider one", () => {
    const root = suite(({ layers, fixture }) => {
        return layers(
          { clock: fixture(() => "clock", { scope: "run" }), db: fixture(() => "db", { scope: "worker" }), warm: fixture(() => "warm", { scope: "feature" }) },
          {
            shared: fixture(({ app }: { app: Record<string, string> }) => `${app["clock"]}+${app["db"]}`, { scope: "worker" }),
            report: fixture(({ app }: { app: Record<string, string> }) => `${app["warm"]}+${app["db"]}`, { scope: "feature" }),
            anything: ({ app }: { app: Record<string, string> }) => [app["clock"], app["db"], app["warm"]].join(),
          }
        );
      });
    const world = stepWorld(root, storesOf());
    expect([world.app["shared"], world.app["report"], world.app["anything"]]).toEqual(["clock+db", "warm+db", "clock,db,warm"]);
  });

  it("throws AM2513 naming both fixtures when a wider fixture reads a narrower one, even to hand it on", () => {
    const root = suite(({ layers, fixture }) => {
        return layers(
          { perScenario: () => [1, 2, 3] },
          {
            reads: fixture(({ app }: { app: Record<string, unknown> }) => app["perScenario"], { scope: "run" }),
            doubles: fixture(({ app }: { app: Record<string, number[]> }) => (app["perScenario"] ?? []).length, { scope: "worker" }),
          }
        );
      });
    const world = stepWorld(root, storesOf());
    for (const name of ["reads", "doubles"]) {
      const error = failure(() => world.app[name]);
      expect(error.code).toBe("AM2513");
      expect(error.message).toContain(`the fixture "${name}" is ${name === "reads" ? "run" : "worker"}-scoped`);
      expect(error.message).toContain('"perScenario", which is scenario-scoped (declared on "root")');
    }
  });

  it("applies the same rule to an inherited fixture", () => {
    const root = suite(({ packageFixture }) => { return { http: packageFixture(() => "http") }; });
    const shop = child(root, "shop", ({ fixture }) => {
        return { db: fixture(({ http }: { http: string }) => http, { scope: "worker" }) };
      });
    const error = failure(() => stepWorld(shop, storesOf()).app["db"]);
    expect(error.code).toBe("AM2513");
    expect(error.message).toContain('"http", which is scenario-scoped (declared on "root")');
  });

  it("holds a hook of a narrow scope to it too: a worker hook reads worker fixtures, not scenario ones", () => {
    const root = suite(({ fixture }) => {
        return { db: fixture(() => "db", { scope: "worker" }), till: () => "till" };
      });
    const stores = storesOf();
    const hook: Reader = { label: 'the BeforeAll hook of "root"', scope: "worker" };
    const surface = fixtureSurface(contextOf(stores), viewOf(root), hook);
    expect((surface.app as Record<string, string>)["db"]).toBe("db");
    const error = failure(() => (surface.app as Record<string, string>)["till"]);
    expect(error.code).toBe("AM2513");
    expect(error.message).toContain('the BeforeAll hook of "root" is worker-scoped, and it read the fixture "till", which is scenario-scoped');
  });
});

describe("teardown", () => {
  it("undoes a fixture before the ones it read, wherever in its factory it registered the cleanup", async () => {
    const log: string[] = [];
    const root = suite(({ layers }) => {
        return layers(
          { first: ({ cleanup }: { cleanup: { add(l: string, f: () => void): void } }) => { cleanup.add("close first", () => log.push("first")); return 1; } },
          {
            second: ({ app, cleanup }: { app: Record<string, number>; cleanup: { add(l: string, f: () => void): void } }) => {
              cleanup.add("close second", () => log.push("second"));
              return Number(app["first"]) + 1;
            },
          }
        );
      });
    const stores = storesOf();
    const world = stepWorld(root, stores);
    expect(world.app["second"]).toBe(2);
    expect(log).toEqual([]);
    await stores.scenario.end();
    // second registered its cleanup before it read first, and is still undone before it: it finished creating later
    expect(log).toEqual(["second", "first"]);
  });

  it("registers a worker fixture's cleanup on the worker's scope, not the scenario's that happened to read it", async () => {
    const log: string[] = [];
    const root = suite(({ fixture }) => {
        return { db: fixture(({ cleanup }: { cleanup: { add(l: string, f: () => void): void } }) => { cleanup.add("disconnect", () => log.push("disconnect")); return "db"; }, { scope: "worker" }) };
      });
    const stores = storesOf();
    expect(stepWorld(root, stores).app["db"]).toBe("db");
    await stores.scenario.end();
    expect(log).toEqual([]);
    await stores.worker.end();
    expect(log).toEqual(["disconnect"]);
  });

  it("runs every teardown even when one fails, then reports them together", async () => {
    const log: string[] = [];
    const store = new ScopeStore("worker", "the worker");
    store.addTeardown("a", () => log.push("a"));
    store.addTeardown("b", () => { throw new Error("b broke"); });
    store.addTeardown("c", () => { throw new Error("c broke"); });
    store.addTeardown("d", () => log.push("d"));
    await expect(store.end()).rejects.toThrow(/2 cleanups failed:\n {2}- cleanup "c" failed: c broke\n {2}- cleanup "b" failed: b broke/);
    expect(log).toEqual(["d", "a"]);
    await expect(store.end()).resolves.toBeUndefined();
  });

  it("uses a teardown list it was given, so a scenario's own cleanups and its fixtures' run in one order", async () => {
    const log: string[] = [];
    const shared: { label: string; fn: () => unknown }[] = [];
    const store = new ScopeStore("scenario", "the scenario", shared);
    shared.push({ label: "from a step", fn: () => log.push("step") });
    store.addTeardown("from a fixture", () => log.push("fixture"));
    await store.end();
    expect(log).toEqual(["fixture", "step"]);
  });

  it("refuses a read after the scope ended (AM2516), and a cleanup registered then", async () => {
    const root = suite(({ fixture }) => { return { db: fixture(() => "db", { scope: "worker" }) }; });
    const stores = storesOf();
    const world = stepWorld(root, stores);
    expect(world.app["db"]).toBe("db");
    await stores.worker.end();
    const error = failure(() => world.app["db"]);
    expect(error.code).toBe("AM2516");
    expect(error.message).toContain('read the fixture "db" after its worker scope ended');
  });

  it("lets a fixture's cleanup read a fixture of its own scope, and undoes it before the one it read", async () => {
    const log: string[] = [];
    type Cleanup = { add(l: string, f: () => unknown): void };
    const root = suite(({ layers }) =>
      layers(
        { db: ({ cleanup }: { cleanup: Cleanup }) => { cleanup.add("close db", () => log.push("db closed")); return { drop: () => log.push("db dropped") }; } },
        {
          repo: ({ app, cleanup }: { app: { db: { drop(): void } }; cleanup: Cleanup }) => {
            app.db;
            cleanup.add("drop", () => app.db.drop());
            return 1;
          },
        }
      )
    );
    const stores = storesOf();
    expect(stepWorld(root, stores).app["repo"]).toBe(1);
    await stores.scenario.end();
    expect(log).toEqual(["db dropped", "db closed"]);
  });

  it("lets a cleanup a step kept on the scope's list read a fixture, as the executor's step cleanups do", async () => {
    const log: string[] = [];
    const root = suite(() => ({ till: () => ({ void: () => log.push("voided") }) }));
    const shared: Teardown[] = [];
    const stores = { ...storesOf(), scenario: new ScopeStore("scenario", "the scenario", shared) };
    const world = stepWorld(root, stores);
    expect(world.app["till"]).toBeDefined();
    shared.push({ label: "void the order", fn: () => world.app["till"].void() });
    await stores.scenario.end();
    expect(log).toEqual(["voided"]);
  });

  it("does not create anything while it unwinds: a teardown reading a fixture that was never read gets AM2516", async () => {
    const root = suite(() => ({ till: () => "till", other: () => "other" }));
    const stores = storesOf();
    const world = stepWorld(root, stores);
    expect(world.app["till"]).toBe("till");
    let seen: unknown;
    stores.scenario.addTeardown("reads other", () => {
      try {
        world.app["other"];
      } catch (error) {
        seen = error;
      }
    });
    await stores.scenario.end();
    expect((seen as SuiteTreeError).code).toBe("AM2516");
  });

  it("refuses a cleanup registered after the scope ended (AM2516) instead of dropping it", async () => {
    let late: ((label: string, fn: () => unknown) => void) | undefined;
    const root = suite(({ fixture }) => ({
      db: fixture(({ cleanup }: { cleanup: { add(l: string, f: () => unknown): void } }) => { late = cleanup.add; return "db"; }, { scope: "worker" }),
    }));
    const stores = storesOf();
    expect(stepWorld(root, stores).app["db"]).toBe("db");
    await stores.worker.end();
    const error = failure(() => late?.("close late", () => undefined));
    expect(error.code).toBe("AM2516");
    expect(error.message).toContain('cleanup.add("close late", fn) was called after its worker scope ended');
    expect(failure(() => stores.worker.addTeardown("x", () => undefined)).code).toBe("AM2516");
  });

  it("accepts a cleanup registered by a teardown while the scope unwinds, and runs it", async () => {
    const log: string[] = [];
    const store = new ScopeStore("scenario", "the scenario");
    store.addTeardown("outer", () => { log.push("outer"); store.addTeardown("inner", () => log.push("inner")); });
    await store.end();
    expect(log).toEqual(["outer", "inner"]);
  });

  it("aborts the signal of a fixture when its scope ends, not when the step that read it ends", async () => {
    let captured: AbortSignal | undefined;
    const root = suite(({ fixture }) => ({
      pool: fixture(({ signal }: { signal: AbortSignal }) => { captured = signal; return "pool"; }, { scope: "worker" }),
    }));
    const stores = storesOf();
    expect(stepWorld(root, stores).app["pool"]).toBe("pool");
    await stores.scenario.end();
    expect(captured?.aborted).toBe(false);
    await stores.worker.end();
    expect(captured?.aborted).toBe(true);
  });

  it("needs a function to run", () => {
    expect(failure(() => new ScopeStore("run").addTeardown("x", 5 as never)).code).toBe("AM2502");
  });
});

describe("asynchronous factories", () => {
  const asyncRoot = () =>
    suite(({ layers, fixture }) => {
        return layers(
          { db: fixture(async () => { await Promise.resolve(); return { url: "memory" }; }, { scope: "worker" }) },
          { repo: ({ app }: { app: Record<string, { url: string }> }) => `repo on ${app["db"]?.url}` }
        );
      });

  it("is awaited by prepare before the code that names it, and its dependents read the settled value", async () => {
    const root = asyncRoot();
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const step = ({ app }: { app: { repo: string } }) => app.repo;
    await prepare(context, step, view, stepReader("root"));
    const surface = fixtureSurface(context, view, stepReader("root"));
    expect((surface.app as Record<string, string>)["repo"]).toBe("repo on memory");
  });

  it("is an AM2517 when read before it is ready, and ready afterwards", async () => {
    const root = asyncRoot();
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const surface = fixtureSurface(context, view, stepReader("root"));
    const error = failure(() => (surface.app as Record<string, unknown>)["db"]);
    expect(error.code).toBe("AM2517");
    expect(error.message).toContain("whose factory is asynchronous");
    await stores.worker.end();
  });

  it("creates an asynchronous fixture once, however many readers wait for it", async () => {
    let calls = 0;
    const root = suite(({ fixture }) => { return { db: fixture(async () => { calls += 1; await Promise.resolve(); return "db"; }, { scope: "worker" }) }; });
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const step = ({ app }: { app: { db: string } }) => app.db;
    await Promise.all([prepare(context, step, view, stepReader("root")), prepare(context, step, view, stepReader("root"))]);
    expect(calls).toBe(1);
  });

  it("fails every reader the same way when the promise rejects", async () => {
    const root = suite(({ fixture }) => { return { db: fixture(async () => { throw new Error("no route to host"); }, { scope: "worker" }) }; });
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    await prepare(context, ({ app }: { app: { db: string } }) => app.db, view, stepReader("root"));
    const surface = fixtureSurface(context, view, stepReader("root"));
    const error = failure(() => (surface.app as Record<string, unknown>)["db"]);
    expect(error.code).toBe("AM2515");
    expect(error.message).toContain("no route to host");
  });

  it("runs a throwing factory once when two callers waited for the same asynchronous dependency", async () => {
    let calls = 0;
    const root = suite(({ layers, fixture }) => {
      return layers(
        { db: fixture(async () => { await Promise.resolve(); return "db"; }, { scope: "worker" }) },
        { repo: fixture(({ app }: { app: Record<string, string> }) => { calls += 1; throw new Error(`no repo on ${app["db"]}`); }, { scope: "worker" }) }
      );
    });
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const step = ({ app }: { app: { repo: string } }) => app.repo;
    await Promise.all([prepare(context, step, view, stepReader("root")), prepare(context, step, view, stepReader("root"))]);
    expect(calls).toBe(1);
    const surface = fixtureSurface(context, view, stepReader("root"));
    expect(failure(() => (surface.app as Record<string, unknown>)["repo"]).code).toBe("AM2515");
    expect(calls).toBe(1);
  });

  it("does not start a fixture whose scope ended while its dependency was being awaited", async () => {
    let started = false;
    const root = suite(({ layers, fixture }) => {
      return layers(
        { db: fixture(async () => { await Promise.resolve(); return "db"; }, { scope: "worker" }) },
        { repo: fixture(({ app }: { app: Record<string, string> }) => { started = true; return `repo on ${app["db"]}`; }, { scope: "worker" }) }
      );
    });
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const preparing = prepare(context, ({ app }: { app: { repo: string } }) => app.repo, view, stepReader("root"));
    await stores.worker.end();
    await preparing;
    expect(started).toBe(false);
  });

  it("does not keep a not-ready read as the fixture's failure: a later read, once its dependency is ready, succeeds (AM2517)", async () => {
    let calls = 0;
    const root = suite(({ layers, fixture }) =>
      layers(
        { db: fixture(async () => { await Promise.resolve(); return "db"; }, { scope: "worker" }) },
        { repo: fixture(({ app }: { app: Record<string, string> }) => { calls += 1; return `repo on ${app["db"]}`; }, { scope: "worker" }) }
      )
    );
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const surface = fixtureSurface(context, view, stepReader("root")).app as Record<string, string>;
    // the first read comes from somewhere the text scan cannot see: the dependency starts, and the factory finds it not ready
    expect(failure(() => surface["repo"]).code).toBe("AM2517");
    // a step that names the fixture prepares it, and reads it
    await prepare(context, ({ app }: { app: { repo: string } }) => app.repo, view, stepReader("root"));
    expect(surface["repo"]).toBe("repo on db");
    expect(calls).toBe(2);
  });

  it("does not keep a not-ready read of an asynchronous dependent either", async () => {
    const root = suite(({ layers, fixture }) =>
      layers(
        { db: fixture(async () => { await Promise.resolve(); await Promise.resolve(); return "db"; }, { scope: "worker" }) },
        { repo: fixture(async ({ app }: { app: Record<string, string> }) => `repo on ${app["db"]}`, { scope: "worker" }) }
      )
    );
    const stores = storesOf();
    const context = contextOf(stores);
    const view = viewOf(root);
    const surface = fixtureSurface(context, view, stepReader("root")).app as Record<string, string>;
    expect(failure(() => surface["repo"]).code).toBe("AM2517");
    await new Promise((resolve) => setTimeout(resolve, 10));
    await prepare(context, ({ app }: { app: { repo: string } }) => app.repo, view, stepReader("root"));
    expect(surface["repo"]).toBe("repo on db");
  });

  it("does not wait forever for a factory that never settles: the other teardowns run, and it is named", async () => {
    const log: string[] = [];
    type Cleanup = { add(l: string, f: () => unknown): void };
    const root = suite(({ layers }) =>
      layers(
        { till: ({ cleanup }: { cleanup: Cleanup }) => { cleanup.add("till down", () => log.push("till down")); return "till"; } },
        { hang: () => new Promise(() => undefined) }
      )
    );
    const stores = { ...storesOf(), scenario: new ScopeStore("scenario", "the scenario", [], 20) };
    const world = stepWorld(root, stores);
    expect(world.app["till"]).toBe("till");
    expect(failure(() => world.app["hang"]).code).toBe("AM2517");
    const started = Date.now();
    const error = await stores.scenario.end().then(() => undefined, (cause: unknown) => cause as Error);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(log).toEqual(["till down"]);
    expect(error?.message).toContain('fixture "hang" was still being created');
    expect(error?.message).toContain("abandoned");
  });

  it("closes what a factory that never finishes had registered before it hung, once, and what it registers later if it finishes", async () => {
    const log: string[] = [];
    let release: (() => void) | undefined;
    type Cleanup = { add(l: string, f: () => unknown): void };
    const root = suite(({ fixture }) => ({
      conn: fixture(
        async ({ cleanup }: { cleanup: Cleanup }) => {
          cleanup.add("close socket", () => log.push("socket closed"));
          await new Promise<void>((resolve) => { release = resolve; });
          cleanup.add("close session", () => log.push("session closed"));
          return "conn";
        },
        { scope: "worker" }
      ),
    }));
    const stores = { ...storesOf(), worker: new ScopeStore("worker", "the worker", [], 50) };
    failure(() => stepWorld(root, stores).app["conn"]);
    const error = await stores.worker.end().then(() => undefined, (cause: unknown) => cause as Error);
    expect(error?.message).toContain('fixture "conn" was still being created');
    expect(log).toEqual(["socket closed"]);
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // only what was registered after the abandonment: the socket is not closed twice
    expect(log).toEqual(["socket closed", "session closed"]);
  });

  it("closes what an abandoned factory had registered before the scope's own teardowns, newest first", async () => {
    const log: string[] = [];
    type Cleanup = { add(l: string, f: () => unknown): void };
    const root = suite(({ layers }) =>
      layers(
        { till: ({ cleanup }: { cleanup: Cleanup }) => { cleanup.add("till down", () => log.push("till down")); return "till"; } },
        { hang: ({ app, cleanup }: { app: Record<string, string>; cleanup: Cleanup }) => { void app["till"]; cleanup.add("hang down", () => log.push("hang down")); return new Promise(() => undefined); } }
      )
    );
    const stores = { ...storesOf(), scenario: new ScopeStore("scenario", "the scenario", [], 50) };
    failure(() => stepWorld(root, stores).app["hang"]);
    await expect(stores.scenario.end()).rejects.toThrow(/abandoned/);
    expect(log).toEqual(["hang down", "till down"]);
  });

  it("reports a failure of what a late-finishing abandoned factory registered, as a process warning (AM2515)", async () => {
    const warnings: { message: string; code?: string }[] = [];
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(((message: string, options?: { code?: string }) => {
      warnings.push({ message, ...(options?.code !== undefined ? { code: options.code } : {}) });
    }) as never);
    try {
      let release: (() => void) | undefined;
      const root = suite(({ fixture }) => ({
        conn: fixture(
          async ({ cleanup }: { cleanup: { add(l: string, f: () => unknown): void } }) => {
            await new Promise<void>((resolve) => { release = resolve; });
            cleanup.add("close socket", () => { throw new Error("EPIPE"); });
            return "conn";
          },
          { scope: "worker" }
        ),
      }));
      const stores = { ...storesOf(), worker: new ScopeStore("worker", "the worker", [], 10) };
      failure(() => stepWorld(root, stores).app["conn"]);
      await expect(stores.worker.end()).rejects.toThrow(/abandoned/);
      expect(warnings).toEqual([]);
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.code).toBe("AM2515");
      expect(warnings[0]?.message).toContain('fixture "conn" finished after its scope ended');
      expect(warnings[0]?.message).toContain("EPIPE");
    } finally {
      emit.mockRestore();
    }
  });

  it("masks a registered secret in that warning", async () => {
    registerSecrets({ API_TOKEN: "synthetic-private-token-123" });
    const warnings: string[] = [];
    const emit = vi.spyOn(process, "emitWarning").mockImplementation(((message: string) => {
      warnings.push(message);
    }) as never);
    try {
      let release: (() => void) | undefined;
      const root = suite(({ fixture }) => ({
        connection: fixture(
          async ({ cleanup }: { cleanup: { add(l: string, f: () => unknown): void } }) => {
            await new Promise<void>((resolve) => { release = resolve; });
            cleanup.add("close connection", () => { throw new Error("failed synthetic-private-token-123"); });
            return "connection";
          },
          { scope: "worker" }
        ),
      }));
      const stores = { ...storesOf(), worker: new ScopeStore("worker", "the worker", [], 10) };
      failure(() => stepWorld(root, stores).app["connection"]);
      await expect(stores.worker.end()).rejects.toThrow(/abandoned/);
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('"connection" finished after its scope ended');
      expect(warnings[0]).toContain("close connection");
      expect(warnings[0]).not.toContain("synthetic-private-token-123");
    } finally {
      emit.mockRestore();
    }
  });

  it("aborts the scope's signal as it starts to end, so a factory that honours it stops", async () => {
    let seen: AbortSignal | undefined;
    const root = suite(({ fixture }) => ({
      conn: fixture(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => { seen = signal; signal.addEventListener("abort", () => reject(new Error("stopped"))); }), { scope: "worker" }),
    }));
    const stores = storesOf();
    failure(() => stepWorld(root, stores).app["conn"]);
    await stores.worker.end();
    expect(seen?.aborted).toBe(true);
  });

  it("waits for a scope to end only after what it started has finished", async () => {
    const log: string[] = [];
    const root = suite(({ fixture }) => {
        return { db: fixture(async ({ cleanup }: { cleanup: { add(l: string, f: () => void): void } }) => { await Promise.resolve(); cleanup.add("close", () => log.push("closed")); return "db"; }, { scope: "worker" }) };
      });
    const stores = storesOf();
    const surface = fixtureSurface(contextOf(stores), viewOf(root), stepReader("root"));
    failure(() => (surface.app as Record<string, unknown>)["db"]);
    await stores.worker.end();
    expect(log).toEqual(["closed"]);
  });
});

describe("names", () => {
  it("rejects a fixture name that is not an identifier (AM2511), because a step finds fixtures by the names in its text", () => {
    for (const name of ["order-service", "my fixture", "1st", "a.b", ""]) {
      const error = failure(() => suite(() => ({ [name]: () => 1 })));
      expect(error.code).toBe("AM2511");
      expect(error.message).toContain("is not a plain identifier");
    }
  });

  it("accepts $, _ and non-ASCII names", () => {
    expect(() => suite(() => ({ $till: () => 1, _db: () => 2, café: () => 3 }))).not.toThrow();
  });
});

describe("what a handler names", () => {
  it("finds the words of a function's text, once", () => {
    const handler = async ({ app, state }: { app: { orders: unknown }; state: unknown }) => `${app.orders}${String(state)}`;
    const words = wordsIn(handler);
    expect(words.has("orders")).toBe(true);
    expect(words.has("state")).toBe(true);
    expect(wordsIn(handler)).toBe(words);
  });

  it("keeps a name with characters beyond ASCII whole", () => {
    expect(wordsIn(({ app }: { app: { café: number } }) => app.café).has("café")).toBe(true);
  });

  it("names only fixtures the reader may read, so a worker hook is not asked for a scenario fixture it mentions", () => {
    const root = suite(({ fixture }) => { return { db: fixture(() => 1, { scope: "worker" }), till: () => 2, other: () => 3 }; });
    const view = viewOf(root);
    const hook = ({ app }: { app: { db: number; till: number } }) => [app.db, app.till];
    expect(namedFixtures(hook, view, { label: "a hook", scope: "worker" }).map((record) => record.name)).toEqual(["db"]);
    expect(namedFixtures(hook, view, stepReader("root")).map((record) => record.name)).toEqual(["db", "till"]);
  });

  it("reads a fixture directly with the same rules", () => {
    const root = suite(() => { return { till: () => "till" }; });
    const record = viewOf(root).app.get("till") as FixtureRecord;
    expect(readFixture(contextOf(storesOf()), record, stepReader("root"))).toBe("till");
  });
});
