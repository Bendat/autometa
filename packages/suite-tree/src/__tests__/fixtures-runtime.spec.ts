import { runInStepScope } from "@autometa/executor";
import { registerTestListener, resetEventBus, type HookDescriptor } from "@autometa/events";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, readNode, resetRegistry, slot } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endCurrentEpoch, endEpoch, epochOf } from "../fixture-runtime";

/**
 * What a fixture is to a running step: the executor's worlds, called the way a host calls them. Each case builds the
 * environment of a feature, runs steps and hooks over runner worlds (`{}`), and ends the scopes the way a host does.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Hook = { type: string; options: { order?: number }; handler: (context: unknown) => unknown };
interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown, only?: { readonly hooksOfChain?: boolean }): Built => {
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    // The collector hands a feature the hooks of its own node and the nodes above it; the default here is every hook.
    hooks: registrations.filter((entry) => entry.kind === "hook" && (only?.hooksOfChain !== true || chain.includes(entry.owner))) as HookRegistration[],
  }) as unknown as Built;
};

const planHooks = (built: Built): Hook[] => Array.from((built.environment["getPlan"]() as { hooksById: Map<string, Hook> }).hooksById.values());
const endScenario = (built: Built) => planHooks(built).find((hook) => hook.type === "afterScenario" && hook.options.order === Number.MIN_SAFE_INTEGER) as Hook;
const endFeature = (built: Built) => planHooks(built).find((hook) => hook.type === "afterFeature" && hook.options.order === Number.MIN_SAFE_INTEGER) as Hook;

const failure = async (run: () => unknown): Promise<SuiteTreeError> => {
  try {
    await run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("scenario fixtures", () => {
  it("are built on first read, shared inside a scenario, and torn down with it, last created first", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ layers }: any) =>
        layers(
          { till: ({ cleanup }: any) => { log.push("till up"); cleanup.add("till", () => log.push("till down")); return { id: 1 }; } },
          { orders: ({ app, cleanup }: any) => { log.push(`orders up on ${app.till.id}`); cleanup.add("orders", () => log.push("orders down")); return "orders"; } }
        ),
    } as never);
    const seen: unknown[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.orders, app.orders, app.till); });
    const built = build(root);
    expect(log).toEqual([]);
    const scenario = {};
    await built.steps[0]?.handler(scenario);
    expect(seen).toEqual(["orders", "orders", { id: 1 }]);
    expect(log).toEqual(["till up", "orders up on 1"]);
    await endScenario(built).handler({ world: scenario });
    expect(log).toEqual(["till up", "orders up on 1", "orders down", "till down"]);
  });

  it("are built again for the next scenario", async () => {
    let built = 0;
    const root = defineSuite({ fixtures: () => ({ till: () => ({ n: (built += 1) }) }) } as never);
    const seen: unknown[] = [];
    root.Given("an order", ({ app }: any) => { seen.push(app.till); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it("run a step's cleanup.add and a fixture's teardown in one order", async () => {
    const log: string[] = [];
    const root = defineSuite({ fixtures: () => ({ till: ({ cleanup }: any) => { cleanup.add("till", () => log.push("till")); return 1; } }) } as never);
    root.Given("an order", ({ app, cleanup }: any) => {
      cleanup.add("before", () => log.push("before"));
      void app.till;
      cleanup.add("after", () => log.push("after"));
    });
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    await endScenario(feature).handler({ world });
    // The fixture the step names is built before the step starts, so it is the first thing to undo last.
    expect(log).toEqual(["after", "before", "till"]);
  });

  it("can read state, and the node's other world members, in a scenario-scoped factory", async () => {
    const { slot } = await import("../index");
    const root = defineSuite({
      state: { note: slot<string>() },
      fixtures: () => ({ shout: ({ state }: any) => String(state.note).toUpperCase() }),
    } as never);
    let read: unknown;
    root.Given("a note", ({ state }: any) => { state.note = "hello"; });
    root.When("it is shouted", ({ app }: any) => { read = app.shout; });
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    await feature.steps[1]?.handler(world);
    expect(read).toBe("HELLO");
  });

  it("hold the slots of their own node as well as the inherited ones, typed so, in a factory and in an override", async () => {
    const root = defineSuite({ state: { inherited: slot<string>() } });
    const group = root.group("with-own-slots", {
      state: { own: slot<number>() },
      fixtures: ({ layers }) =>
        layers(
          { seeded: ({ state }) => { state.own = 2; return `${state.inherited}-${state.own}`; } },
          { sum: ({ state, app }) => `${app.seeded}:${state.own + 1}` },
        ),
    });
    const module = group.module("with-more", {
      state: { deeper: slot<boolean>() },
      fixtures: ({ override }) => ({ seeded: override(({ state }) => `${state.inherited}/${state.own}/${String(state.deeper)}`) }),
    });
    const seen: unknown[] = [];
    group.Given("an inherited slot", ({ state }) => { state.inherited = "hi"; });
    group.When("the fixtures are read", ({ app }) => { seen.push(app.seeded, app.sum); });
    module.Given("every slot is set", ({ state }) => { state.inherited = "hi"; state.own = 5; state.deeper = true; });
    module.When("the override is read", ({ app }) => { seen.push(app.seeded); });

    const first = build(group);
    const world = {};
    await first.steps[0]?.handler(world);
    await first.steps[1]?.handler(world);
    expect(seen).toEqual(["hi-2", "hi-2:3"]);

    const second = build(module);
    const deeper = {};
    await second.steps[2]?.handler(deeper);
    await second.steps[3]?.handler(deeper);
    expect(seen[2]).toBe("hi/5/true");
  });

  it("are waited for when their factory is asynchronous, if the step names them", async () => {
    const root = defineSuite({ fixtures: () => ({ db: async () => { await Promise.resolve(); return "connected"; } }) } as never);
    let read: unknown;
    root.Given("a query", async ({ app }: any) => { read = app.db; });
    await build(root).steps[0]?.handler({});
    expect(read).toBe("connected");
  });
});

describe("worker and run fixtures", () => {
  const rootWith = (log: string[]) =>
    defineSuite({
      fixtures: ({ fixture }: any) => ({
        db: fixture(({ cleanup }: any) => { log.push("db up"); cleanup.add("db", () => log.push("db down")); return { name: "db" }; }, { scope: "worker" }),
        license: fixture(({ cleanup }: any) => { log.push("license up"); cleanup.add("license", () => log.push("license down")); return "licence"; }, { scope: "run" }),
      }),
    } as never);

  it("are shared by the scenarios of a worker, and end with it: worker first, then run", async () => {
    const log: string[] = [];
    const root = rootWith(log);
    const seen: unknown[] = [];
    root.Given("a query", ({ app }: any) => { seen.push(app.db, app.license); });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(seen[0]).toBe(seen[2]);
    expect(log).toEqual(["db up", "license up"]);
    await endEpoch(epochOf());
    expect(log).toEqual(["db up", "license up", "db down", "license down"]);
  });

  it("are shared across features of one process, which build one environment each", async () => {
    const log: string[] = [];
    const root = rootWith(log);
    root.Given("a query", ({ app }: any) => void app.db);
    await build(root).steps[0]?.handler({});
    await build(root).steps[0]?.handler({});
    expect(log).toEqual(["db up"]);
  });

  it("start again after the scopes ended (a worker that runs another file)", async () => {
    const log: string[] = [];
    const root = rootWith(log);
    root.Given("a query", ({ app }: any) => void app.db);
    await build(root).steps[0]?.handler({});
    await endEpoch(epochOf());
    await build(root).steps[0]?.handler({});
    expect(log).toEqual(["db up", "db down", "db up"]);
  });

  it("are a scope violation (AM2513) for a worker fixture that reads a scenario one, whoever reads it", async () => {
    const root = defineSuite({
      fixtures: ({ layers, fixture }: any) =>
        layers({ till: () => 1 }, { report: fixture(({ app }: any) => app.till, { scope: "worker" }) }),
    } as never);
    root.Given("a report", ({ app }: any) => void app.report);
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.code).toBe("AM2513");
    expect(error.message).toContain('"report" is worker-scoped');
  });
});

describe("feature fixtures", () => {
  it("are shared by the scenarios of one feature and end after its AfterFeature hooks and cleanups", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ fixture }: any) => ({
        menu: fixture(({ cleanup }: any) => { log.push("menu up"); cleanup.add("menu", () => log.push("menu down")); return "menu"; }, { scope: "feature" }),
      }),
    } as never);
    root.Given("a menu", ({ app }: any) => void app.menu);
    root.BeforeFeature(({ cleanup, app }: any) => { void app.menu; cleanup.add("hook", () => log.push("hook")); });
    const feature = build(root);
    const featureWorld = {};
    await feature.hooks[0]?.handler({ world: featureWorld });
    await feature.steps[0]?.handler({});
    await feature.steps[0]?.handler({});
    expect(log).toEqual(["menu up"]);
    await endFeature(feature).handler({ world: featureWorld });
    expect(log).toEqual(["menu up", "hook", "menu down"]);
  });

  it("are not shared between features", async () => {
    let built = 0;
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ menu: fixture(() => (built += 1), { scope: "feature" }) }) } as never);
    root.Given("a menu", ({ app }: any) => void app.menu);
    await build(root).steps[0]?.handler({});
    await build(root).steps[0]?.handler({});
    expect(built).toBe(2);
  });

  it("are refused in a scenario-scoped world's reverse: a BeforeFeature hook cannot read a scenario fixture (AM2513)", async () => {
    const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    root.BeforeFeature(({ app }: any) => void app.till);
    const error = await failure(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.code).toBe("AM2513");
  });
});

describe("BeforeRun, BeforeAll, AfterAll and AfterRun", () => {
  it("run once per process, in order, with the worker's and the run's fixtures, and end with the process's scopes", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ fixture }: any) => ({
        db: fixture(({ cleanup }: any) => { cleanup.add("db", () => log.push("db down")); return "db"; }, { scope: "worker" }),
        license: fixture(() => "licence", { scope: "run" }),
      }),
    } as never);
    root.BeforeRun(({ app }: any) => { log.push(`before run ${app.license}`); });
    root.BeforeAll(({ app }: any) => { log.push(`before all ${app.db}`); });
    root.AfterAll(({ app }: any) => { log.push(`after all ${app.db}`); });
    root.AfterRun(({ app }: any) => { log.push(`after run ${app.license}`); });
    const first = build(root);
    const second = build(root);
    expect(planHooks(first).map((hook) => `${hook.type}:${hook.options.order}`)).toContain(`beforeFeature:${Number.MIN_SAFE_INTEGER}`);
    // Two features, one process: each feature's beforeFeature hooks fire, the set-up runs once.
    for (const feature of [first, second]) {
      await feature.hooks[0]?.handler({ world: {} });
      await feature.hooks[1]?.handler({ world: {} });
      await feature.hooks[2]?.handler({ world: {} });
      await feature.hooks[3]?.handler({ world: {} });
    }
    expect(log).toEqual(["before run licence", "before all db"]);
    await endEpoch(epochOf());
    expect(log).toEqual(["before run licence", "before all db", "after all db", "db down", "after run licence"]);
  });

  describe("tear down in the reverse of their set-up, wherever the features that owe them finish", () => {
    // The runner reports a feature's AfterFeature hooks in teardown order, and different features report in the order
    // they finish: a feature of a group may be the first to finish, or the last. The end of the scopes must not depend on it.
    const declare = (log: string[]) => {
      const root = defineSuite({});
      const shop = (root as any).group("shop", {});
      const till = (shop as any).module("till", {});
      root.AfterAll(() => { log.push("root after"); });
      shop.AfterAll(() => { log.push("shop after"); });
      shop.AfterAll(() => { log.push("shop after, registered last"); });
      till.AfterAll(() => { log.push("till after"); });
      return { root, shop, till };
    };
    const report = async (feature: Built, direction: "forward" | "backward"): Promise<void> => {
      const hooks = planHooks(feature).filter((entry) => entry.type === "afterFeature");
      for (const hook of direction === "forward" ? hooks : [...hooks].reverse()) {
        await hook.handler({ world: {} });
      }
    };

    it.each(["forward", "backward"] as const)("end a group's hooks before the root's, the last registered first, when its feature reports %s", async (direction) => {
      const log: string[] = [];
      const { till } = declare(log);
      await report(build(till, { hooksOfChain: true }), direction);
      await endEpoch(epochOf());
      expect(log).toEqual(["till after", "shop after, registered last", "shop after", "root after"]);
    });

    it("end the hooks of a group first when a feature of the root reported before a feature of the group", async () => {
      const log: string[] = [];
      const { root, shop } = declare(log);
      await report(build(root, { hooksOfChain: true }), "forward");
      expect(epochOf().after.size).toBe(1);
      await report(build(shop, { hooksOfChain: true }), "forward");
      await endEpoch(epochOf());
      expect(log).toEqual(["shop after, registered last", "shop after", "root after"]);
    });

    it("end a hook with an explicit order before one without, and by its order among those", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      const shop = (root as any).group("shop", {});
      root.AfterAll(() => { log.push("root, no order"); });
      root.AfterAll({ order: 1 }, () => { log.push("root, order 1"); });
      shop.AfterAll(() => { log.push("shop, no order"); });
      shop.AfterAll({ order: 2 }, () => { log.push("shop, order 2"); });
      await report(build(shop, { hooksOfChain: true }), "forward");
      await endEpoch(epochOf());
      expect(log).toEqual(["shop, order 2", "root, order 1", "shop, no order", "root, no order"]);
    });

    it("end AfterAll hooks before AfterRun hooks, each in its own order", async () => {
      const log: string[] = [];
      const root = defineSuite({});
      const shop = (root as any).group("shop", {});
      root.AfterRun(() => { log.push("root run"); });
      shop.AfterRun(() => { log.push("shop run"); });
      root.AfterAll(() => { log.push("root all"); });
      shop.AfterAll(() => { log.push("shop all"); });
      await report(build(shop, { hooksOfChain: true }), "forward");
      await endEpoch(epochOf());
      expect(log).toEqual(["shop all", "root all", "shop run", "root run"]);
    });
  });

  it("fail every feature that needs a set-up that failed, with the same error", async () => {
    const root = defineSuite({});
    let calls = 0;
    root.BeforeAll(() => { calls += 1; throw new Error("no database"); });
    const first = build(root);
    const second = build(root);
    const one = await failure(() => first.hooks[0]?.handler({ world: {} }));
    const two = await failure(() => second.hooks[0]?.handler({ world: {} }));
    expect(one.message).toBe("no database");
    expect(two).toBe(one);
    expect(calls).toBe(1);
  });

  it.each([["AfterAll", "afterAll"], ["AfterRun", "afterRun"]] as const)(
    "tells the listeners which hook failed when an %s hook throws at the end of the process",
    async (name, kind) => {
      resetEventBus();
      const heard: { readonly error: unknown; readonly hook: HookDescriptor | undefined }[] = [];
      const stop = registerTestListener({
        onError({ event }) {
          heard.push({ error: event.error, hook: event.metadata?.["hook"] as HookDescriptor | undefined });
        },
      });
      try {
        const root = defineSuite({});
        const thrown = new Error("the till stuck");
        if (name === "AfterAll") {
          root.AfterAll(() => { throw thrown; });
        } else {
          root.AfterRun(() => { throw thrown; });
        }
        const feature = build(root);
        for (const hook of planHooks(feature).filter((entry) => entry.type === "afterFeature")) {
          await hook.handler({ world: {} });
        }
        await expect(endCurrentEpoch()).rejects.toBe(thrown);
        expect(heard).toHaveLength(1);
        expect(heard[0]?.error).toBe(thrown);
        expect(heard[0]?.hook?.kind).toBe(kind);
        // Where the hook is written, as the call that declared it (the CLI's own specs check the file).
        expect(heard[0]?.hook?.source).toMatch(/:\d+:\d+$/u);
      } finally {
        stop();
      }
    }
  );

  it("keeps each failure of the end of the process as the cause of the one error it throws", async () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ db: fixture(({ cleanup }: any) => { cleanup.add("db", () => { throw new Error("db stuck"); }); return "db"; }, { scope: "worker" }) }) } as never);
    const first = new Error("all failed");
    root.Given("a db", ({ app }: any) => { void app.db; });
    root.AfterAll(() => { throw first; });
    const feature = build(root);
    await feature.steps[0]?.handler({});
    for (const hook of planHooks(feature).filter((entry) => entry.type === "afterFeature")) {
      await hook.handler({ world: {} });
    }
    const error = await failure(() => endCurrentEpoch());
    expect(error.message).toContain("2 things failed at the end of the run");
    const causes = (error as unknown as { cause: Error[] }).cause;
    expect(causes[0]).toBe(first);
    expect(causes[1]?.message).toContain('fixture "db"');
    expect(causes[1]?.message).toContain("db stuck");
  });

  it("have no scenario state (AM2510), and a scenario fixture is out of reach (AM2513)", async () => {
    const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    root.BeforeAll((world: any) => void world.state);
    const state = await failure(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(state.code).toBe("AM2510");
    expect(state.message).toContain("worker-scoped");
    resetRegistry();
    epochOf().before.clear();
    const other = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    other.BeforeAll(({ app }: any) => void app.till);
    const scope = await failure(() => build(other).hooks[0]?.handler({ world: {} }));
    expect(scope.code).toBe("AM2513");
  });

  it("run their cleanups with the worker, and name the failures together with the fixtures' own", async () => {
    const root = defineSuite({});
    root.BeforeAll(({ cleanup }: any) => { cleanup.add("close the pool", () => { throw new Error("stuck"); }); });
    const feature = build(root);
    await feature.hooks[0]?.handler({ world: {} });
    const error = await failure(() => endEpoch(epochOf()));
    expect(error.message).toContain('cleanup "close the pool" failed: stuck');
  });
});

describe("cleanups that read fixtures", () => {
  it("lets a fixture's cleanup read a fixture of its own scope while the scenario ends", async () => {
    const log: string[] = [];
    const root = defineSuite({
      fixtures: ({ layers }: any) =>
        layers(
          { db: () => ({ drop: () => log.push("db dropped") }) },
          { repo: ({ app, cleanup }: any) => { void app.db; cleanup.add("drop", () => app.db.drop()); return 1; } }
        ),
    } as never);
    root.Given("a repo", ({ app }: any) => void app.repo);
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    await endScenario(feature).handler({ world });
    expect(log).toEqual(["db dropped"]);
  });

  it("lets a step's cleanup read a scenario fixture the step read, while the scenario ends", async () => {
    const log: string[] = [];
    const root = defineSuite({ fixtures: () => ({ till: () => ({ void: () => log.push("order voided") }) }) } as never);
    root.Given("an order", ({ app, cleanup }: any) => {
      void app.till;
      cleanup.add("void the order", () => app.till.void());
    });
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    await endScenario(feature).handler({ world });
    expect(log).toEqual(["order voided"]);
  });

  it("refuses a step's cleanup.add made after the scenario ended, instead of dropping it (AM2516)", async () => {
    const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    let late: ((label: string, fn: () => unknown) => void) | undefined;
    root.Given("an order", ({ app, cleanup }: any) => { void app.till; late = cleanup.add; });
    const feature = build(root);
    const world = {};
    await feature.steps[0]?.handler(world);
    await endScenario(feature).handler({ world });
    expect(() => late?.("too late", () => undefined)).toThrow(/AM2516|after its scenario scope ended/);
  });
});

describe("a step that ends while its fixtures are prepared", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const timeout = { milliseconds: 20, createError: () => new Error("timed out") };

  it("does not run the handler afterwards (the step's timeout came first)", async () => {
    const root = defineSuite({ fixtures: () => ({ slow: async () => { await sleep(120); return "slow"; } }) } as never);
    let ran = false;
    root.Given("a slow thing", ({ app }: any) => { void app.slow; ran = true; });
    const feature = build(root);
    await expect(runInStepScope(() => feature.steps[0]?.handler({}), timeout)).rejects.toThrow("timed out");
    await sleep(300);
    expect(ran).toBe(false);
  });

  it("does not run a hook's handler afterwards either", async () => {
    const root = defineSuite({ fixtures: () => ({ slow: async () => { await sleep(120); return "slow"; } }) } as never);
    let ran = false;
    root.Before(({ app }: any) => { void app.slow; ran = true; });
    const feature = build(root);
    await expect(runInStepScope(() => feature.hooks[0]?.handler({ world: {} }), timeout)).rejects.toThrow("timed out");
    await sleep(300);
    expect(ran).toBe(false);
  });

  it("does not run a BeforeAll handler afterwards either", async () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ slow: fixture(async () => { await sleep(120); return "slow"; }, { scope: "worker" }) }) } as never);
    let ran = false;
    root.BeforeAll(({ app }: any) => { void app.slow; ran = true; });
    const feature = build(root);
    const beforeFeature = planHooks(feature).filter((hook) => hook.type === "beforeFeature").pop() as Hook;
    await expect(runInStepScope(() => beforeFeature.handler({ world: {} }), timeout)).rejects.toThrow("timed out");
    await sleep(300);
    expect(ran).toBe(false);
  });
});

describe("a process hook that ended while its fixtures were prepared (AM2520)", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const timeout = { milliseconds: 20, createError: () => new Error("timed out") };
  const slowWorker = () =>
    defineSuite({ fixtures: ({ fixture }: any) => ({ slow: fixture(async () => { await sleep(120); return "slow"; }, { scope: "worker" }) }) } as never);

  it("fails every later feature, instead of remembering the BeforeAll as done", async () => {
    const root = slowWorker();
    let ran = 0;
    root.BeforeAll(({ app }: any) => { void app.slow; ran += 1; });
    const first = build(root);
    const second = build(root);
    const beforeOf = (feature: Built) => planHooks(feature).filter((hook) => hook.type === "beforeFeature").pop() as Hook;
    await expect(runInStepScope(() => beforeOf(first).handler({ world: {} }), timeout)).rejects.toThrow("timed out");
    await sleep(200);
    const later = await failure(() => beforeOf(second).handler({ world: {} }));
    expect(later.code).toBe("AM2520");
    expect(later.message).toContain('the worker-scoped hook of "root" ended before the fixtures it names were ready');
    expect(ran).toBe(0);
    // and a third feature sees the same error, not a success
    expect((await failure(() => beforeOf(first).handler({ world: {} }))).code).toBe("AM2520");
  });

  it("does the same for BeforeRun", async () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ slow: fixture(async () => { await sleep(120); return "slow"; }, { scope: "run" }) }) } as never);
    let ran = 0;
    root.BeforeRun(({ app }: any) => { void app.slow; ran += 1; });
    const feature = build(root);
    const before = planHooks(feature).filter((hook) => hook.type === "beforeFeature").pop() as Hook;
    await expect(runInStepScope(() => before.handler({ world: {} }), timeout)).rejects.toThrow("timed out");
    await sleep(200);
    expect((await failure(() => before.handler({ world: {} }))).code).toBe("AM2520");
    expect(ran).toBe(0);
  });

  it("reports an AfterAll that ended the same way as a failure of the end of the scopes", async () => {
    const root = slowWorker();
    let ran = 0;
    root.AfterAll(({ app }: any) => { void app.slow; ran += 1; });
    const feature = build(root);
    for (const hook of planHooks(feature).filter((entry) => entry.type === "afterFeature")) {
      await hook.handler({ world: {} });
    }
    const [entry] = [...epochOf().after.values()];
    let inner: Promise<void> | undefined;
    await expect(runInStepScope(() => (inner = entry?.run()) as Promise<void>, timeout)).rejects.toThrow("timed out");
    await expect(inner).rejects.toMatchObject({ code: "AM2520" });
    expect(ran).toBe(0);
  });
});

describe("a fixture's signal", () => {
  it("belongs to the fixture's scope: it does not abort when the step that read the fixture ends", async () => {
    let captured: AbortSignal | undefined;
    const root = defineSuite({
      fixtures: ({ fixture }: any) => ({ pool: fixture(({ signal }: any) => { captured = signal; return "pool"; }, { scope: "worker" }) }),
    } as never);
    root.Given("a pool", ({ app }: any) => void app.pool);
    const feature = build(root);
    await feature.steps[0]?.handler({});
    expect(captured?.aborted).toBe(false);
    await endCurrentEpoch();
    expect(captured?.aborted).toBe(true);
  });

  it("is still a step's own signal in a step", async () => {
    let seen: AbortSignal | undefined;
    const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    root.Given("a step", ({ signal }: any) => { seen = signal; });
    await build(root).steps[0]?.handler({});
    expect(seen?.aborted).toBe(true);
  });
});

describe("a feature that runs again in the same module", () => {
  it("gets feature fixtures of its own each time (a runner that repeats a file)", async () => {
    let built = 0;
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ menu: fixture(() => (built += 1), { scope: "feature" }) }) } as never);
    const seen: unknown[] = [];
    root.Given("a menu", ({ app }: any) => { seen.push(app.menu); });
    const feature = build(root);
    const beforeFeature = planHooks(feature).find((hook) => hook.type === "beforeFeature") as Hook;
    for (let run = 0; run < 2; run += 1) {
      await beforeFeature.handler({ world: {} });
      await feature.steps[0]?.handler({});
      await endFeature(feature).handler({ world: {} });
    }
    expect(seen).toEqual([1, 2]);
  });
});

describe("the end of the scopes", () => {
  it("reports a failure once when parallel root afterAll hooks all ask for the end: the first caller rejects, the rest resolve", async () => {
    epochOf().worker.addTeardown("drop", () => { throw new Error("drop failed"); });
    const outcomes = await Promise.allSettled([endCurrentEpoch(), endCurrentEpoch(), endCurrentEpoch()]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    expect(String((outcomes[0] as PromiseRejectedResult).reason)).toContain("drop failed");
  });

  it("shares one ending between callers that ask at the same time, so AfterAll and AfterRun run once", async () => {
    const log: string[] = [];
    const root = defineSuite({ fixtures: () => ({ till: () => 1 }) } as never);
    root.AfterAll(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); log.push("after all"); });
    root.AfterRun(() => { log.push("after run"); });
    root.Given("a till", ({ app }: any) => void app.till);
    const feature = build(root);
    await feature.steps[0]?.handler({});
    for (const hook of planHooks(feature).filter((entry) => entry.type === "afterFeature")) {
      await hook.handler({ world: {} });
    }
    epochOf().worker.addTeardown("w", () => log.push("worker ended"));
    await Promise.all([endCurrentEpoch(), endCurrentEpoch(), endCurrentEpoch()]);
    expect(log).toEqual(["after all", "worker ended", "after run"]);
  });

  it("is what the host asks for after its last test, and doing it twice does nothing more", async () => {
    const log: string[] = [];
    epochOf().worker.addTeardown("w", () => log.push("worker ended"));
    await endCurrentEpoch();
    await endCurrentEpoch();
    expect(log).toEqual(["worker ended"]);
  });

  it("is a no-op when nothing started", async () => {
    await expect(endCurrentEpoch()).resolves.toBeUndefined();
  });
});

describe("a factory that wraps one the user wrote", () => {
  // `wrapper` calls the user's `wrapped`, which reads an asynchronous fixture. Run once in a scenario, it says how often the
  // wrapper had to run: once when the asynchronous fixture was ready first, twice when the first run found it not ready.
  const wrapperRuns = async (lists: boolean): Promise<{ runs: number; read: unknown }> => {
    let runs = 0;
    const wrapped = ({ app }: any) => app.slow;
    const wrapper = (world: unknown) => { runs += 1; return wrapped(world as never); };
    if (lists) {
      Object.defineProperty(wrapper, Symbol.for("@autometa/suite-tree/wraps"), { value: [wrapped] });
    }
    const root = defineSuite({
      fixtures: ({ layers }: any) => layers({ slow: async () => { await Promise.resolve(); return "ready"; } }, { wrapped: wrapper }),
    } as never);
    let read: unknown;
    root.Given("a read", ({ app }: any) => { read = app.wrapped; });
    await build(root).steps[0]?.handler({});
    return { runs, read };
  };

  it("finds the asynchronous fixtures the wrapped function names, when the wrapper lists it: ready before the first run", async () => {
    expect(await wrapperRuns(true)).toEqual({ runs: 1, read: "ready" });
  });

  it("does not, when the wrapper does not list it: the text of the wrapper names nothing, and the first run finds nothing ready", async () => {
    expect((await wrapperRuns(false)).runs).toBe(2);
  });
});

describe("nested modules (D-100 6.6)", () => {
  it("make a step, a fixture and a hook of a group and a module above visible to a submodule three levels down", async () => {
    const log: string[] = [];
    const root = defineSuite({});
    const shop = (root as any).group("shop", { fixtures: () => ({ till: () => "till" }) });
    const billing = (shop as any).module("billing", { fixtures: () => ({ ledger: ({ app }: any) => `ledger of ${app.till}` }) });
    const refunds = (billing as any).module("refunds", {});
    shop.Before(() => { log.push("before, on shop"); });
    shop.Given("the shop is open", () => { log.push("open"); });
    billing.When("a refund is asked for", ({ app }: any) => { log.push(`asked, ${app.ledger}`); });
    refunds.Then("the refund is kept", ({ app }: any) => { log.push(`kept, ${app.ledger} at ${app.till}`); });
    const built = build(refunds, { hooksOfChain: true });
    const world = {};
    for (const hook of planHooks(built).filter((entry) => entry.type === "beforeScenario")) {
      await hook.handler({ world });
    }
    for (const step of built.steps) {
      await step.handler(world);
    }
    expect(log).toEqual(["before, on shop", "open", "asked, ledger of till", "kept, ledger of till at till"]);
  });

  it("run a submodule's AfterAll hook first, then its module's, its group's and the root's, when a feature reports", async () => {
    const log: string[] = [];
    const root = defineSuite({});
    const shop = (root as any).group("shop", {});
    const billing = (shop as any).module("billing", {});
    const refunds = (billing as any).module("refunds", {});
    root.AfterAll(() => { log.push("root after"); });
    shop.AfterAll(() => { log.push("shop after"); });
    billing.AfterAll(() => { log.push("billing after"); });
    refunds.AfterAll(() => { log.push("refunds after"); });
    const feature = build(refunds, { hooksOfChain: true });
    for (const hook of planHooks(feature).filter((entry) => entry.type === "afterFeature")) {
      await hook.handler({ world: {} });
    }
    await endEpoch(epochOf());
    expect(log).toEqual(["refunds after", "billing after", "shop after", "root after"]);
  });

  it("list a feature's Before hooks from the root down to the submodule, in registration order", async () => {
    const log: string[] = [];
    const root = defineSuite({});
    const shop = (root as any).group("shop", {});
    const billing = (shop as any).module("billing", {});
    const refunds = (billing as any).module("refunds", {});
    root.Before(() => { log.push("root"); });
    shop.Before(() => { log.push("shop"); });
    billing.Before(() => { log.push("billing"); });
    refunds.Before(() => { log.push("refunds"); });
    const built = build(refunds, { hooksOfChain: true });
    const before = planHooks(built).filter((entry) => entry.type === "beforeScenario");
    expect(before).toHaveLength(4);
    for (const hook of before) {
      await hook.handler({ world: {} });
    }
    expect(log).toEqual(["root", "shop", "billing", "refunds"]);
  });
});
