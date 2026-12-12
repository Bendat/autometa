// current() answers a step or hook of its own node or below it, while that step runs (D-108, AM2502).
// Cases 1 to 8 are the node rule, 9 to 15 the ended rule; F1 to F3 run a feature through the executor, as a host does.
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineStepPack, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import { chainOf, runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Hook = { type: string; options: { order?: number }; handler: (context: unknown) => unknown };
interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: unknown) => unknown }[];
  readonly environment: Record<string, any>;
}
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
const planHooks = (built: Built): Hook[] => Array.from((built.environment["getPlan"]() as { hooksById: Map<string, Hook> }).hooksById.values());
const endScenario = (built: Built) => planHooks(built).find((hook) => hook.type === "afterScenario" && hook.options.order === Number.MIN_SAFE_INTEGER) as Hook;
const say = (run: () => unknown): unknown => {
  try {
    return run();
  } catch (error) {
    return error instanceof SuiteTreeError ? error.code : `threw ${(error as Error).name}`;
  }
};
const failure = async (run: () => unknown): Promise<SuiteTreeError> => {
  try {
    await run();
  } catch (error) {
    if (error instanceof SuiteTreeError) {
      return error;
    }
    throw error;
  }
  throw new Error("expected a failure");
};
const later = <T>(value: T, ms = 5): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), ms));
const outcome = async (run: () => unknown): Promise<string> => {
  try {
    await run();
    return "passed";
  } catch (error) {
    return error instanceof SuiteTreeError ? error.code : `threw ${(error as Error).message}`;
  }
};
const get = (port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    request({ port, host: "127.0.0.1", agent: false }, (response) => { response.resume(); response.on("end", () => resolve()); }).on("error", reject).end();
  });

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("current() of a node (D-108 item 1): a node's current() answers a step or hook of that node or of a node below it", () => {
  it("1. a sibling's step is AM2502, and the message names both nodes and what to call", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", { fixtures: () => ({ till: () => "shop till" }) } as never);
    const bar: any = root.group("bar", {});
    bar.When("the bar asks the shop's current()", () => shop.current().app.till);
    const built = build(bar);
    const error = await failure(() => built.steps[0]?.handler({}));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('current() on "shop" was called while a step or hook of "bar" was running');
    expect(error.message).toContain("the root's serves every step");
  });

  it("2. an inherited step in the shop's own feature has the root's world, so the shop's current() refuses there; the shop's own step beside it is answered", async () => {
    const root: any = defineSuite({ fixtures: () => ({ http: () => "root http" }) } as never);
    const shop: any = root.group("shop", { fixtures: ({ override }: any) => ({ http: override(() => "shop http"), till: () => "shop till" }) } as never);
    const seen: unknown[] = [];
    const helper = (): void => { const world = shop.current(); seen.push(world.app.http, world.app.till); };
    root.When("a root step calls the shop's helper", () => helper());
    shop.When("a shop step calls the shop's helper", () => helper());
    const built = build(shop);
    const raw = {};
    const error = await failure(() => built.steps[0]?.handler(raw));
    expect(error.message).toContain('current() on "shop" was called while a step or hook of "root" was running');
    await built.steps[1]?.handler(raw);
    expect(seen).toEqual(["shop http", "shop till"]);
  });

  it("3. a root Before hook in the shop's feature is refused the same way", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", { fixtures: () => ({ till: () => "shop till" }) } as never);
    root.Before(() => { void shop.current().app.till; });
    const built = build(shop);
    expect((await failure(() => built.hooks[0]?.handler({ world: {} }))).code).toBe("AM2502");
  });

  it("4. allowed: the node's own step, a step of a module below it, and the root's current() anywhere", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", { fixtures: () => ({ till: () => "shop till" }) } as never);
    const checkout: any = shop.module("checkout");
    const seen: unknown[] = [];
    shop.When("the shop's own step", function (this: unknown) { seen.push(shop.current() === this, root.current() === this); });
    checkout.When("a step of the module below", function (this: unknown) { seen.push(shop.current() === this, shop.current().app.till, root.current() === this, checkout.current() === this); });
    const built = build(checkout);
    const raw = {};
    for (const step of built.steps) {
      await step.handler(raw);
    }
    expect(seen).toEqual([true, true, true, "shop till", true, true]);
  });

  it("5. the module's current() in its group's step is refused: the group's world has not what the module declares", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", {});
    const checkout: any = shop.module("checkout", { fixtures: () => ({ card: () => "card" }) } as never);
    shop.When("the shop asks the module's current()", () => checkout.current());
    const built = build(checkout);
    expect((await failure(() => built.steps[0]?.handler({}))).message).toContain('current() on "shop/checkout" was called while a step or hook of "shop" was running');
  });

  it("6. a node whose name starts with another's is not below it", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", {});
    const shopFloor: any = root.group("shop-floor", {});
    shopFloor.When("the floor asks the shop's current()", () => shop.current());
    const built = build(shopFloor);
    expect((await failure(() => built.steps[0]?.handler({}))).code).toBe("AM2502");
  });

  it("7. a pack's step runs as the node that attached the pack: that node's current() is answered in it", async () => {
    const seen: unknown[] = [];
    let ask: () => unknown = () => undefined;
    const tally = defineStepPack("tally", {}, ({ When }: any) => { When("the pack's step", function (this: unknown) { seen.push(ask() === this); }); }) as any;
    const root: any = defineSuite({});
    const shop: any = root.group("shop", { use: [tally] } as never);
    ask = () => shop.current();
    const built = build(shop);
    await built.steps[0]?.handler({});
    expect(seen).toEqual([true]);
  });

  it("8. a process hook is a hook of its node as well", async () => {
    const root: any = defineSuite({});
    const shop: any = root.group("shop", {});
    const seen: unknown[] = [];
    shop.BeforeAll(function (this: unknown) { seen.push(shop.current() === this, root.current() === this); });
    root.BeforeAll(() => { seen.push(say(() => shop.current())); });
    const built = build(shop);
    for (const hook of planHooks(built).filter((entry) => entry.type === "beforeFeature")) {
      await outcome(() => hook.handler({ world: {} }));
    }
    expect(seen.sort()).toEqual(["AM2502", true, true].sort());
  });
});

describe("current() after its step ended (D-108 item 2): current() refuses once the step or hook the call belongs to has ended", () => {
  it("9. a timer a step left behind is AM2502, and the message says what it is and what to do", async () => {
    const seen: unknown[] = [];
    let fired: Promise<void> = Promise.resolve();
    const root: any = defineSuite({});
    root.When("a step leaves a timer", () => {
      fired = new Promise((resolve) => setTimeout(() => {
        try { root.current(); } catch (error) { seen.push((error as Error).message); }
        resolve();
      }, 10));
    });
    const built = build(root);
    await built.steps[0]?.handler({});
    await fired;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('AM2502  current() on "root" was called after the step or hook of "root" that the call belongs to had ended');
    expect(seen[0]).toContain("Await the work before the step ends");
  });

  it("10. while the step still runs, its own callbacks are answered: a timer it awaits, a promise it awaits", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({});
    root.When("a step awaits its timer", async function (this: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const mine = this;
      await new Promise<void>((resolve) => setTimeout(() => { seen.push(root.current() === mine); resolve(); }, 5));
      await later(undefined).then(() => seen.push(root.current() === mine));
    });
    const built = build(root);
    await built.steps[0]?.handler({});
    expect(seen).toEqual([true, true]);
  });

  it("11. a helper nobody awaited is told so by current(), not by whatever it touches next", async () => {
    const seen: unknown[] = [];
    let fired: Promise<void> = Promise.resolve();
    const root: any = defineSuite({ fixtures: () => ({ basket: () => ({}) }) } as never);
    const saveLater = async (): Promise<void> => {
      await later(undefined, 10);
      seen.push(say(() => root.current().app.basket));
    };
    root.When("a step forgets to await", () => { fired = saveLater(); });
    root.When("the next scenario's step", async () => { await fired; });
    const built = build(root);
    const a = {};
    await built.steps[0]?.handler(a);
    await endScenario(built).handler({ world: a });
    await built.steps[1]?.handler({});
    expect(seen).toEqual(["AM2502"]);
  });

  it("12. a listener on something a worker fixture opened is refused, where it was given another scenario's world; the same listener handed what it needs works", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({
      fixtures: ({ fixture }: any) => ({
        server: fixture(async ({ cleanup }: any) => {
          const server = createServer();
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          cleanup.add("close the server", () => new Promise((resolve) => server.close(resolve)));
          return server;
        }, { scope: "worker" }),
      }),
    } as never);
    root.When("the server is read", ({ app }: any) => { void app.server; });
    root.When("a request is recorded", async ({ app, log }: any) => {
      app.server.once("request", (_request: unknown, response: any) => {
        seen.push(say(() => root.current()), typeof log);
        response.end("ok");
      });
      await get((app.server.address() as AddressInfo).port);
    });
    const built = build(root);
    const a = {};
    await built.steps[0]?.handler(a);
    await endScenario(built).handler({ world: a });
    await built.steps[1]?.handler({});
    expect(seen).toEqual(["AM2502", "function"]);
  });

  it("13. a cleanup a step registered is given the step back, so current() is answered in it", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({});
    root.When("a step registers a cleanup", function (this: unknown, { cleanup }: any) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const mine = this;
      cleanup.add("look", () => { seen.push(root.current() === mine); });
    });
    const built = build(root);
    const a = {};
    await built.steps[0]?.handler(a);
    await endScenario(built).handler({ world: a });
    expect(seen).toEqual([true]);
  });

  it("14. a hook that overran its timeout has ended: what is left of its handler is refused", async () => {
    const seen: unknown[] = [];
    let rest: Promise<void> = Promise.resolve();
    const root: any = defineSuite({});
    root.Before({ timeout: 10 }, () => {
      rest = later(undefined, 40).then(() => { seen.push(say(() => root.current())); });
      return rest;
    });
    const built = build(root);
    expect(await outcome(() => built.hooks[0]?.handler({ world: {} }))).not.toBe("passed");
    await rest;
    expect(seen).toEqual(["AM2502"]);
  });

  it("15. with D-107: a callback a factory left behind is answered while the step that read the fixture runs, and refused after it", async () => {
    const seen: unknown[] = [];
    let stepWorld: unknown;
    let early: Promise<void> = Promise.resolve();
    let late: Promise<void> = Promise.resolve();
    const root: any = defineSuite({
      fixtures: () => ({
        poller: () => {
          early = new Promise((resolve) => setTimeout(() => { seen.push(root.current() === stepWorld); resolve(); }, 5));
          late = new Promise((resolve) => setTimeout(() => { seen.push(say(() => root.current())); resolve(); }, 30));
          return {};
        },
      }),
    } as never);
    root.When("the poller is read", async function (this: unknown, { app }: any) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      stepWorld = this;
      void app.poller;
      await early;
    });
    const built = build(root);
    await built.steps[0]?.handler({});
    await late;
    expect(seen).toEqual([true, "AM2502"]);
  });
});

describe("current() through the executor (D-108)", () => {
  it("F1. a helper nobody awaited: the scenario it started in passes, and in the next one current() refuses it", async () => {
    const seen: unknown[] = [];
    let left: Promise<void> = Promise.resolve();
    const root: any = defineSuite({});
    const saveLater = async (): Promise<void> => { await later(undefined, 15); seen.push(say(() => root.current())); };
    root.Given("a step forgets to await", () => { left = saveLater(); });
    root.Given("the next scenario waits", async function (this: unknown) { await left; seen.push(root.current() === this); });
    expect(await runFeature(root, "Feature: F\n  Scenario: a\n    Given a step forgets to await\n  Scenario: b\n    Given the next scenario waits\n")).toEqual([]);
    expect(seen).toEqual(["AM2502", true]);
  });

  it("F2. an inherited step in a group's feature: the group's current() fails that step with AM2502, and the root's is answered", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({});
    const shop: any = root.group("shop", { fixtures: () => ({ till: () => "shop till" }) } as never);
    root.Given("a root step asks the root", function (this: unknown) { seen.push(root.current() === this); });
    root.Given("a root step asks the shop", () => shop.current().app.till);
    shop.Given("a shop step asks the shop", () => { seen.push(shop.current().app.till); });
    const failures = await runFeature(root, "Feature: F\n  Scenario: a\n    Given a root step asks the root\n    Given a shop step asks the shop\n    Given a root step asks the shop\n", shop);
    expect(seen).toEqual([true, "shop till"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('AM2502  current() on "shop" was called while a step or hook of "root" was running');
  });

  it("F3. a step that overran its timeout has ended: what is left of its handler is refused", async () => {
    const seen: unknown[] = [];
    let rest: Promise<void> = Promise.resolve();
    const root: any = defineSuite({});
    root.Given("a slow step", { timeout: 20 }, () => {
      rest = later(undefined, 80).then(() => { seen.push(say(() => root.current())); });
      return rest;
    });
    const failures = await runFeature(root, "Feature: F\n  Scenario: a\n    Given a slow step\n");
    await rest;
    expect(failures).toHaveLength(1);
    expect(seen).toEqual(["AM2502"]);
  });
});
