import { EnsureError, is } from "@autometa/assertions";
import { registerTestListener, resetEventBus, type AttachmentEvent } from "@autometa/events";
import { isScenarioPendingError, runInStepScope, runWithAttachmentContext, setStepDocstringInfo } from "@autometa/executor";
import { createStepArgumentMatcher } from "@autometa/executor/internal";
import { docStringOf, type SimplePickle } from "@autometa/gherkin";
import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineFacet, defineMatcher, defineParameterType, defineStepPack, defineSuite, getRegistry, readNode, resetRegistry, response } from "../index";
import { getStepContext } from "../internal";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";

/**
 * The executor's world, called the way a host calls it: a step definition's handler takes the runner's world and the
 * step's parameters, a hook's takes the hook context. The kit's hosts (Vitest, Jest, Playwright, standalone) run the
 * same code on whole features; these cases pin each member down.
 */

const toBeEven = defineMatcher({ check: (actual: number) => ({ pass: actual % 2 === 0 }) });
const toBeSoon = defineMatcher({ check: async (actual: number) => ({ pass: actual < 10 }) });
const size = defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() });

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const metaOf = (node: unknown): NodeMeta => readNode(node) as NodeMeta;

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
  readonly environment: Record<string, any>;
}

const build = (node: unknown, only?: { steps?: StepRegistration[]; hooks?: HookRegistration[] }): Built => {
  const meta = metaOf(node);
  const registrations = getRegistry().registrations;
  const result = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: only?.steps ?? (registrations.filter((entry) => entry.kind === "step") as StepRegistration[]),
    hooks: only?.hooks ?? (registrations.filter((entry) => entry.kind === "hook") as HookRegistration[]),
  });
  return result as unknown as Built;
};

const failure = async (run: () => unknown): Promise<Error> => {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a failure");
};

beforeEach(() => {
  resetRegistry();
});

describe("steps", () => {
  it("receive their parameters, then the world, and `this` is that world", async () => {
    const root = defineSuite({ parameterTypes: [size] });
    let seen: unknown[] = [];
    let self: unknown;
    root.Given("a {size} cup of {int} shots", function (this: unknown, ...received: unknown[]) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      self = this;
      seen = received;
    });
    const { steps } = build(root);
    await steps[0]?.handler({}, "SMALL", 2);
    expect(seen.slice(0, 2)).toEqual(["SMALL", 2]);
    expect(self).toBe(seen[2]);
  });

  it("carry their timeout as it is, and no tags (steps do not take tags, D-98)", () => {
    const root = defineSuite({});
    root.Given("a slow cup", { timeout: 5000 }, () => undefined);
    const { steps } = build(root);
    expect(steps[0]).toMatchObject({ options: { timeout: 5000, tags: [] } });
  });

  it("carry a set-up step's perf option, which only a load reads (D-201)", () => {
    const root = defineSuite({});
    root.Given("the café has espresso in stock", { perf: "setup" }, () => undefined);
    root.When("I order an espresso", () => undefined);
    const { steps } = build(root);
    expect(steps[0]).toMatchObject({ options: { perf: "setup" } });
    expect(steps[1]).toMatchObject({ options: { tags: [] } });
    expect(steps[1]).not.toMatchObject({ options: { perf: expect.anything() as unknown } });
  });

  it("have a world with `ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `ready`, `run`, `unique`, `feature`, `scenario`, `step`, `table` and `docString`", async () => {
    const root = defineSuite({});
    let names: string[] = [];
    root.Given("a world", function (this: object) {
      names = Object.keys(this);
    });
    await build(root).steps[0]?.handler({});
    expect(names.sort()).toEqual(["attach", "cleanup", "docString", "ensure", "feature", "is", "log", "ready", "run", "scenario", "signal", "skip", "state", "step", "table", "unique"]);
  });
});

describe("ensure", () => {
  const run = async (body: (world: Record<string, any>) => unknown, declaration: object = {}): Promise<unknown> => {
    resetRegistry();
    const root = defineSuite(declaration);
    root.Given("a check", body as never);
    return build(root).steps[0]?.handler({});
  };

  it("passes `toBe` and `toEqual` on equal values and fails with a message that shows both", async () => {
    await run(({ ensure }) => {
      ensure(2).toBe(2);
      ensure({ a: [1, { b: 2 }] }).toEqual({ a: [1, { b: 2 }] });
    });
    const toBeThree = await failure(() => run(({ ensure }) => ensure(2).toBe(3)));
    expect(toBeThree.message).toContain("Expected: 3");
    expect(toBeThree.message).toContain("Received: 2");
    const toBeB = await failure(() => run(({ ensure }) => ensure("a").toBe("b")));
    expect(toBeB.message).toContain('Expected: "b"');
    expect(toBeB.message).toContain('Received: "a"');
    const unequal = await failure(() => run(({ ensure }) => ensure({ a: 1 }).toEqual({ a: 2 })));
    expect(unequal.message).toContain("toEqual");
    expect(unequal.message).toContain('"a": 2');
    expect((await failure(() => run(({ ensure }) => ensure(1).toEqual({ a: undefined })))).message).toContain("toEqual");
  });

  it("has the matchers of the node and its ancestors", async () => {
    const root = defineSuite({ assertions: { matchers: { toBeEven } } });
    const cafe = root.group("cafe", {});
    cafe.Given("a check", ({ ensure }: any) => ensure(4).toBeEven());
    cafe.Given("a failing check", ({ ensure }: any) => ensure(3).toBeEven());
    const { steps } = build(cafe);
    await steps[0]?.handler({});
    const failed = await failure(() => steps[1]?.handler({}));
    expect(failed.message).toContain("Expected value to pass toBeEven()");
    expect(failed.message).toContain("Received: 3");
  });

  it("waits for an asynchronous matcher before the step ends", async () => {
    const root = defineSuite({ assertions: { matchers: { toBeSoon } } });
    root.Given("a check", ({ ensure }: any) => ensure(3).toBeSoon());
    root.Given("a failing check", ({ ensure }: any) => ensure(30).toBeSoon());
    const { steps } = build(root);
    await steps[0]?.handler({});
    const failed = await failure(() => steps[1]?.handler({}));
    expect(failed.message).toContain("Expected value to pass toBeSoon()");
    expect(failed.message).toContain("Received: 30");
  });

  it("offers a facet under `ensure`", async () => {
    const received: unknown[] = [];
    await run(({ ensure }) => received.push(ensure.status.is(200)), {
      assertions: { facets: { status: defineFacet(() => ({ is: (code: number) => code })) } },
    });
    expect(received).toEqual([200]);
  });

  it("matches `is.<matcher>` on the expected side of `toEqual`, at any depth", async () => {
    const declaration = { assertions: { matchers: { toBeEven } } };
    await run(({ ensure, is }) => ensure({ rows: [{ n: 2 }, { n: 4 }] }).toEqual({ rows: [{ n: is.toBeEven() }, { n: is.toBeEven() }] }), declaration);
    const odd = await failure(() =>
      run(({ ensure, is }) => ensure({ rows: [{ n: 2 }, { n: 3 }] }).toEqual({ rows: [{ n: is.toBeEven() }, { n: is.toBeEven() }] }), declaration)
    );
    expect(odd.message).toContain("toEqual");
    expect(odd.message).toContain("is.toBeEven()");
    const wrongShape = await failure(() => run(({ ensure, is }) => ensure([1]).toEqual({ n: is.toBeEven() }), declaration));
    expect(wrongShape.message).toContain("toEqual");
    expect((await failure(() => run(({ ensure, is }) => ensure({ n: 1, m: 2 }).toEqual({ n: is.toBeEven() }), declaration))).message).toContain("toEqual");
  });

  it("refuses an asynchronous matcher inside `toEqual`", async () => {
    const error = await failure(() =>
      run(({ ensure, is }) => ensure(1).toEqual(is.toBeSoon()), { assertions: { matchers: { toBeSoon } } })
    );
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(error.message).toContain("asynchronous");
  });

  it("collects every failure of a soft node and reports them when the step ends", async () => {
    const root = defineSuite({ assertions: { mode: "soft" } });
    root.Given("one failure", ({ ensure }: any) => ensure(1).toBe(2));
    root.Given("two failures", ({ ensure }: any) => {
      ensure(1).toBe(2);
      ensure("a").toBe("b");
    });
    const { steps } = build(root);
    const one = await failure(() => steps[0]?.handler({}));
    expect(one.message).toContain("1 assertion failed");
    expect(one.message).toContain("Received: 1");
    const two = await failure(() => steps[1]?.handler({}));
    expect(two.message).toContain("2 assertions failed");
    expect(two.message).toContain('Received: "a"');
  });
});

describe("the rest of the world", () => {
  it("`skip` marks the scenario pending with the reason", async () => {
    const root = defineSuite({});
    root.Given("a skip", ({ skip }: any) => skip("no machine today"));
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(isScenarioPendingError(error)).toBe(true);
    expect(error.message).toContain("no machine today");
  });

  it("`cleanup` runs what was added after the scenario, last in, first out, and reports what failed", async () => {
    const root = defineSuite({});
    const order: string[] = [];
    root.Given("a mess", ({ cleanup }: any) => {
      cleanup.add("first", () => order.push("first"));
      cleanup.add("second", () => order.push("second"));
    });
    root.Given("a failing mess", ({ cleanup }: any) => {
      cleanup.add("bad", () => {
        throw new Error("jammed");
      });
      cleanup.add("worse", () => {
        throw new Error("stuck");
      });
    });
    const built = build(root);
    const cleanupHook = (
      Array.from(
        (built.environment.getPlan as () => { hooksById: Map<string, { type: string; options: { order?: number }; handler: (c: unknown) => unknown }> })().hooksById.values()
      ).find((hook) => hook.type === "afterScenario" && hook.options.order === Number.MIN_SAFE_INTEGER)
    ) as { handler: (c: unknown) => unknown };
    const world = {};
    await built.steps[0]?.handler(world);
    await cleanupHook.handler({ world });
    expect(order).toEqual(["second", "first"]);

    const other = {};
    await built.steps[1]?.handler(other);
    const error = await failure(() => cleanupHook.handler({ world: other }));
    expect(error.message).toContain('cleanup "worse" failed: stuck');
    expect(error.message).toContain('cleanup "bad" failed: jammed');
    // A scenario with nothing to clean up has nothing to report.
    await expect(cleanupHook.handler({ world: {} })).resolves.toBeUndefined();
  });

  it("`cleanup` in a feature hook runs after the feature's AfterFeature hooks, last in, first out, and reports what failed", async () => {
    const root = defineSuite({});
    const order: string[] = [];
    root.BeforeFeature(({ cleanup }: any) => {
      cleanup.add("first", () => order.push("first"));
      cleanup.add("second", () => order.push("second"));
    });
    root.AfterFeature(({ cleanup }: any) => {
      order.push("after feature");
      cleanup.add("late", () => order.push("late"));
    });
    const built = build(root);
    const plan = (built.environment.getPlan as () => { hooksById: Map<string, { type: string; options: { order?: number }; handler: (c: unknown) => unknown }> })();
    const hooks = Array.from(plan.hooksById.values());
    const cleanupHook = hooks.find((hook) => hook.type === "afterFeature" && hook.options.order === Number.MIN_SAFE_INTEGER);
    expect(cleanupHook).toBeDefined();
    const world = {};
    await built.hooks[0]?.handler({ world });
    await built.hooks[1]?.handler({ world });
    expect(order).toEqual(["after feature"]);
    await cleanupHook?.handler({ world });
    expect(order).toEqual(["after feature", "late", "second", "first"]);
    // The scenarios' own cleanup is not run by it, and a feature with nothing to clean up has nothing to report.
    await expect(cleanupHook?.handler({ world: {} })).resolves.toBeUndefined();

    resetRegistry();
    const again = defineSuite({});
    again.BeforeFeature(({ cleanup }: any) => {
      cleanup.add("bad", () => {
        throw new Error("jammed");
      });
      cleanup.add("worse", () => {
        throw new Error("stuck");
      });
    });
    const second = build(again);
    const secondHook = Array.from(
      (second.environment.getPlan as () => { hooksById: Map<string, { type: string; options: { order?: number }; handler: (c: unknown) => unknown }> })().hooksById.values()
    ).find((hook) => hook.type === "afterFeature" && hook.options.order === Number.MIN_SAFE_INTEGER) as { handler: (c: unknown) => unknown };
    const other = {};
    await second.hooks[0]?.handler({ world: other });
    const error = await failure(() => secondHook.handler({ world: other }));
    expect(error.message).toContain('cleanup "worse" failed: stuck');
    expect(error.message).toContain('cleanup "bad" failed: jammed');
  });

  it("`cleanup.add` needs a function", async () => {
    const root = defineSuite({});
    root.Given("a mess", ({ cleanup }: any) => cleanup.add("nothing", "not a function"));
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(SuiteTreeError);
  });

  it("`scenario`, `step`, `table` and `docString` are empty outside a running scenario", async () => {
    const root = defineSuite({});
    let seen: unknown;
    root.Given("a peek", ({ scenario, step, table, docString }: any) => {
      seen = { scenario, step, table, docString };
    });
    await build(root).steps[0]?.handler({});
    expect(seen).toEqual({ scenario: { name: "", tags: [], startedAt: expect.any(Date) }, step: { text: "", keyword: "", type: "unknown", line: 0 }, table: undefined, docString: undefined });
  });

  it("`log` and `attach` take text, bytes and data, and do nothing outside a running step", async () => {
    const root = defineSuite({});
    root.Given("a note", ({ log, attach }: any) => {
      log("hello");
      attach("greeting", "hello");
      attach("bytes", new Uint8Array([1, 2]));
      attach("data", { a: 1 });
    });
    await expect(build(root).steps[0]?.handler({})).resolves.toBeUndefined();
  });

  describe("`log`", () => {
    const pickle = { feature: { name: "F" }, scenario: { name: "S" } } as unknown as SimplePickle;

    /** What a step's `log` writes, as the attachment events a listener hears. */
    const entriesOf = async (step: (world: any) => void): Promise<{ mediaType: string; body: string }[]> => {
      const seen: AttachmentEvent[] = [];
      resetEventBus();
      registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
      const root = defineSuite({});
      root.Given("a note", step);
      await runWithAttachmentContext({ pickle }, async () => {
        await build(root).steps[0]?.handler({});
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      resetEventBus();
      return seen.map((event) => ({ mediaType: event.mediaType, body: event.body }));
    };

    it("records one string as it did before: Cucumber's log type, bare", async () => {
      expect(await entriesOf(({ log }) => log("hello"))).toEqual([{ mediaType: "text/x.cucumber.log+plain", body: "hello" }]);
    });

    it("takes console-shaped arguments and formats them as the console does", async () => {
      const entries = await entriesOf(({ log }) => {
        log("placed", 201);
        log("order %s is %d", "A-1", 7);
        log({ a: { b: { c: { d: { e: { f: 1 } } } } } });
        log("a %", "b");
        log("100%d");
      });
      expect(entries.map((entry) => entry.body)).toEqual([
        "placed 201",
        "order A-1 is 7",
        "{\n  a: {\n    b: { c: { d: { e: [Object] } } }\n  }\n}",
        "a % b",
        "100%d",
      ]);
    });

    it("records `log.debug`, `log.info`, `log.warn` and `log.error` at their own level, from the log API", async () => {
      const entries = await entriesOf(({ log }) => {
        log.debug("a");
        log.info("b");
        log.warn("slow");
        log.error("c", 1);
      });
      expect(entries).toEqual([
        { mediaType: "text/x.cucumber.log+plain;level=debug", body: "a" },
        { mediaType: "text/x.cucumber.log+plain", body: "b" },
        { mediaType: "text/x.cucumber.log+plain;level=warn", body: "slow" },
        { mediaType: "text/x.cucumber.log+plain;level=error", body: "c 1" },
      ]);
    });

    it("can be handed to code that takes a logger and calls its methods unbound", async () => {
      const entries = await entriesOf(({ log }) => {
        const { warn } = log;
        warn("detached");
      });
      expect(entries).toEqual([{ mediaType: "text/x.cucumber.log+plain;level=warn", body: "detached" }]);
    });
  });

  it("`attach` takes a media type and a file name: a known extension sets the media type, and both reach the event", async () => {
    const pickle = { feature: { name: "F" }, scenario: { name: "S" } } as unknown as SimplePickle;
    const seen: AttachmentEvent[] = [];
    resetEventBus();
    registerTestListener({ onAttachment: ({ event }) => void seen.push(event) });
    const root = defineSuite({});
    root.Given("a screenshot", ({ attach }: any) => {
      attach("shot.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      attach("report", "# Done", { mediaType: "text/markdown", fileName: "report.md" });
      attach("order", { id: 7 });
    });
    await runWithAttachmentContext({ pickle }, async () => {
      await build(root).steps[0]?.handler({});
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    resetEventBus();
    expect(seen.map((event) => [event.name, event.mediaType, event.fileName])).toEqual([
      ["shot.png", "image/png", undefined],
      ["report", "text/markdown", "report.md"],
      ["order", "application/json", undefined],
    ]);
  });

  it("`signal` is aborted once the step has ended", async () => {
    const root = defineSuite({});
    let signal: { aborted: boolean } | undefined;
    root.Given("a signal", (world: any) => {
      signal = world.signal;
      expect(world.signal.aborted).toBe(false);
    });
    await build(root).steps[0]?.handler({});
    expect(signal?.aborted).toBe(true);
  });

  it("`current()` is the world of the running step, and fails outside one", async () => {
    const root = defineSuite({});
    let inside: unknown;
    let world: unknown;
    root.Given("a helper", function (this: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      world = this;
      inside = root.current();
    });
    const raw = {};
    await build(root).steps[0]?.handler(raw);
    expect(inside).toBe(world);
    expect(() => root.current()).toThrow(/outside a running step/u);
  });
});

describe("hooks", () => {
  it("register on the runner's hook of their kind, with their tags and order", () => {
    const root = defineSuite({});
    root.Before({ tags: "@fast", order: 3 }, () => undefined);
    root.After(() => undefined);
    root.BeforeStep(() => undefined);
    root.AfterStep(() => undefined);
    root.BeforeFeature(() => undefined);
    root.AfterFeature(() => undefined);
    root.BeforeRule(() => undefined);
    root.AfterRule(() => undefined);
    const { hooks } = build(root);
    expect(hooks.map((hook) => (hook as unknown as { type: string }).type)).toEqual([
      "beforeScenario",
      "afterScenario",
      "beforeStep",
      "afterStep",
      "beforeFeature",
      "afterFeature",
      "beforeRule",
      "afterRule",
    ]);
    expect(hooks[0]).toMatchObject({ options: { tags: ["@fast"], order: 3 } });
  });

  it("call their handler with the world as the argument and as `this`", async () => {
    const root = defineSuite({});
    let seen: unknown[] = [];
    root.Before(function (this: unknown, world: unknown) {
      seen = [this, world];
    });
    await build(root).hooks[0]?.handler({ world: {} });
    expect(seen[0]).toBe(seen[1]);
  });
});

describe("the registry", () => {
  it("holds the executor, which builds an environment for a request", () => {
    const root = defineSuite({});
    root.Given("a cup", () => undefined);
    const meta = metaOf(root);
    const built = getRegistry().executor?.createEnvironment({ feature: { name: "Feature", tags: [], uri: "features/test.feature" }, node: "root", chain: [meta], steps: getRegistry().registrations as StepRegistration[], hooks: [] });
    expect(built?.steps).toHaveLength(1);
    expect(typeof (built?.environment as { coordinateFeature?: unknown }).coordinateFeature).toBe("function");
  });
});

describe("the world of a node", () => {
  it("is the node's own over the runner's world, whichever of its hooks and steps ran first", async () => {
    const root = defineSuite({});
    const group = root.group("shop", { assertions: { matchers: { toBeEven }, mode: "soft" } });
    const seen: string[] = [];
    root.Before(({ ensure }: any) => {
      seen.push(`root:${typeof ensure(2).toBeEven}`);
    });
    group.Given("an even number", ({ ensure }: any) => {
      seen.push(`group:${typeof ensure(2).toBeEven}`);
      // The group is soft: both failures are collected, not the first thrown.
      ensure(1).toBe(2);
      ensure(1).toBe(3);
    });
    const built = build(group);
    const raw = {};
    await built.hooks[0]?.handler({ world: raw });
    const error = await failure(() => built.steps[0]?.handler(raw));
    expect(seen).toEqual(["root:undefined", "group:function"]);
    expect(error.message).toContain("2 assertions failed");
  });

  it("sees the running step through current(), and the step that called it after a hook of another node", async () => {
    const root = defineSuite({});
    const group = root.group("shop", {});
    let fromHook: unknown;
    let fromStep: unknown;
    let stepWorld: unknown;
    root.Before(() => {
      fromHook = root.current();
    });
    group.Given("a step", function (this: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      stepWorld = this;
      fromStep = group.current();
    });
    const built = build(group);
    const raw = {};
    await built.hooks[0]?.handler({ world: raw });
    await built.steps[0]?.handler(raw);
    expect(fromHook).toBeDefined();
    expect(fromHook).not.toBe(stepWorld);
    expect(fromStep).toBe(stepWorld);
  });
});

describe("the signal", () => {
  it("is aborted when the executor abandons a handler that overran its timeout", async () => {
    const root = defineSuite({});
    let signal: { aborted: boolean } | undefined;
    root.Given("a slow step", (world: any) => {
      signal = world.signal;
      return new Promise(() => undefined);
    });
    const { steps } = build(root);
    const raw = {};
    const outcome = await failure(() =>
      runInStepScope(() => steps[0]?.handler(raw), { milliseconds: 20, createError: () => new Error("timed out") })
    );
    expect(outcome.message).toBe("timed out");
    expect(signal?.aborted).toBe(true);
  });
});

describe("an asynchronous matcher that fails", () => {
  it("raises no unhandled rejection while the step awaits something else, and fails the step", async () => {
    const toBeNever = defineMatcher({
      check: async () => {
        throw new Error("matcher blew up");
      },
    });
    const root = defineSuite({ assertions: { matchers: { toBeNever } } });
    root.Given("a check", async ({ ensure }: any) => {
      ensure(1).toBeNever();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const error = await failure(() => build(root).steps[0]?.handler({}));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(error.message).toBe("matcher blew up");
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });

  it("leaves nothing behind for the next step when its own step threw", async () => {
    const toBeNever = defineMatcher({
      check: async () => ({ pass: false }),
    });
    const root = defineSuite({ assertions: { matchers: { toBeNever }, mode: "soft" } });
    root.Given("a throwing step", ({ ensure }: any) => {
      ensure(1).toBeNever();
      ensure(1).toBe(2);
      throw new Error("the step's own error");
    });
    root.Given("a clean step", () => undefined);
    const { steps } = build(root);
    const raw = {};
    // The step's own error is listed beside what it collected (as `ensure.all` does), and nothing is left for the next step.
    const first = await failure(() => steps[0]?.handler(raw));
    expect(first.message).toContain("3 assertions failed");
    expect(first.message).toContain("the step's own error");
    await expect(steps[1]?.handler(raw)).resolves.toBeUndefined();
  });
});

describe("a step the executor gave up on", () => {
  it("takes its pending assertions and soft failures with it, so the next hook is not failed by them", async () => {
    const toBeNever = defineMatcher({ check: () => new Promise<{ pass: boolean }>(() => undefined) });
    const root = defineSuite({ assertions: { matchers: { toBeNever }, mode: "soft" } });
    root.Given("a stuck step", ({ ensure }: any) => {
      ensure(1).toBe(2);
      ensure(1).toBeNever();
      return new Promise(() => undefined);
    });
    root.After(() => undefined);
    const { steps, hooks } = build(root);
    const raw = {};
    const outcome = await failure(() =>
      runInStepScope(() => steps[0]?.handler(raw), { milliseconds: 20, createError: () => new Error("timed out") })
    );
    expect(outcome.message).toBe("timed out");
    // Neither the unresolved matcher nor the collected failure reaches the hook that follows.
    await expect(hooks[0]?.handler({ world: raw })).resolves.toBeUndefined();
  });
});

describe("the signal of an abandoned step", () => {
  it("stays aborted for a handler that polls it after the timeout", async () => {
    const root = defineSuite({});
    let sawAbort: Promise<boolean> | undefined;
    root.Given("a polling step", (world: any) => {
      sawAbort = new Promise<boolean>((resolve) => {
        const poll = (): void => {
          if (world.signal.aborted) {
            resolve(true);
            return;
          }
          setTimeout(poll, 5);
        };
        poll();
      });
      return new Promise(() => undefined);
    });
    const { steps } = build(root);
    await failure(() =>
      runInStepScope(() => steps[0]?.handler({}), { milliseconds: 20, createError: () => new Error("timed out") })
    );
    await expect(sawAbort).resolves.toBe(true);
  });
});

describe("equality", () => {
  it("compares symbol keys", async () => {
    const key = Symbol("value");
    const root = defineSuite({});
    root.Given("equal symbols", ({ ensure }: any) => ensure({ [key]: 1 }).toEqual({ [key]: 1 }));
    root.Given("different symbols", ({ ensure }: any) => ensure({ [key]: 1 }).toEqual({ [key]: 2 }));
    const { steps } = build(root);
    await steps[0]?.handler({});
    expect((await failure(() => steps[1]?.handler({}))).message).toContain("toEqual");
  });

  it("compares sparse arrays as the assertions package does: a hole is not a present entry, but reads as `undefined`", async () => {
    /* eslint-disable no-sparse-arrays -- the holes are the subject */
    const root = defineSuite({ assertions: { matchers: { toBeEven } } });
    root.Given("a hole on the expected side", ({ ensure }: any) => ensure([42]).toEqual(new Array(1)));
    root.Given("a hole on the actual side", ({ ensure }: any) => ensure(new Array(1)).toEqual([42]));
    root.Given("a hole against undefined", ({ ensure }: any) => ensure([undefined]).toEqual(new Array(1)));
    root.Given("undefined against a hole", ({ ensure }: any) => ensure(new Array(1)).toEqual([undefined]));
    root.Given("a hole in the middle", ({ ensure }: any) => ensure([1, , 3]).toEqual([1, 2, 3]));
    root.Given("holes in both", ({ ensure }: any) => ensure([1, , 3]).toEqual([1, , 3]));
    root.Given("a nested hole", ({ ensure }: any) => ensure({ rows: [[1, , 3]] }).toEqual({ rows: [[1, 2, 3]] }));
    root.Given("a matcher at a hole", ({ ensure, is }: any) => ensure(new Array(1)).toEqual([is.toBeEven()]));
    /* eslint-enable no-sparse-arrays */
    const { steps } = build(root);
    for (const position of [0, 1, 4, 6]) {
      expect((await failure(() => steps[position]?.handler({}))).message).toContain("toEqual");
    }
    // `toEqual` ignores sparseness (Jest's rule, which the assertions package follows): a hole and `undefined` are equal.
    for (const position of [2, 3, 5]) {
      await steps[position]?.handler({});
    }
    // `is.<matcher>` judges whatever stands at the index: a hole is `undefined` to it.
    expect((await failure(() => steps[7]?.handler({}))).message).toContain("toEqual");
  });

  it("compares circular structures", async () => {
    const root = defineSuite({});
    root.Given("a cycle", ({ ensure }: any) => {
      const a: Record<string, unknown> = {};
      a.self = a;
      const b: Record<string, unknown> = {};
      b.self = b;
      ensure(a).toEqual(a);
      ensure(a).toEqual(b);
    });
    await expect(build(root).steps[0]?.handler({})).resolves.toBeUndefined();
  });
});

describe("an asynchronous matcher inside toEqual that rejects", () => {
  it("raises the diagnostic and no unhandled rejection", async () => {
    const toReject = defineMatcher({
      check: async () => {
        throw new Error("matcher blew up");
      },
    });
    const root = defineSuite({ assertions: { matchers: { toReject } } });
    root.Given("a check", ({ ensure, is }: any) => ensure(1).toEqual(is.toReject()));
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      const error = await failure(() => build(root).steps[0]?.handler({}));
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(error).toBeInstanceOf(SuiteTreeError);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", listener);
    }
  });
});

describe("current() in a hook", () => {
  it("is the hook's world wherever the runner runs the hook", async () => {
    const root = defineSuite({});
    let seen: unknown;
    let hookWorld: unknown;
    root.After(function (this: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      hookWorld = this;
      seen = root.current();
    });
    await build(root).hooks[0]?.handler({ world: {} });
    expect(seen).toBe(hookWorld);
  });
});

describe("a step on a node outside the feature's chain (global scoping): parameter types", () => {
  const request = (feature: unknown) => {
    const meta = metaOf(feature);
    return {
      feature: { name: "Feature", tags: [], uri: "features/test.feature" },
      node: meta.path,
      chain: chainOf(meta),
      steps: getRegistry().registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
      hooks: [],
    };
  };
  const convert = (built: Built, index: number, text: string): unknown[] => {
    const plan = (built.environment.getPlan as () => { parameterRegistry: never; stepsById: Map<string, { expression: string }> })();
    const definition = Array.from(plan.stepsById.values())[index] as { expression: string };
    return createStepArgumentMatcher(definition.expression, plan.parameterRegistry)(text, {});
  };

  it("converts with the types of the step's own chain", () => {
    const root = defineSuite({});
    const orders = root.group("orders", { parameterTypes: [defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() })] });
    orders.Given("a {size} coffee", () => undefined);
    const built = createTreeEnvironment(request(root)) as unknown as Built;
    expect(convert(built, 0, "a large coffee")).toEqual(["LARGE"]);
  });

  it("keeps a sibling's type of the same name apart from the feature's own, and from other siblings'", () => {
    const root = defineSuite({});
    const shop = root.group("shop", { parameterTypes: [defineParameterType({ name: "size", regexp: /\d+/, transformer: (text) => Number(text) })] });
    const orders = root.group("orders", { parameterTypes: [defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() })] });
    shop.Given("a shelf of {size} and {int}", () => undefined);
    orders.Given("a {size} coffee", () => undefined);
    root.Given("a plain {int}", () => undefined);
    const built = createTreeEnvironment(request(root)) as unknown as Built;
    expect(convert(built, 0, "a shelf of 12 and 3")).toEqual([12, 3]);
    expect(convert(built, 1, "a small coffee")).toEqual(["SMALL"]);
    expect(convert(built, 2, "a plain 7")).toEqual([7]);
  });

  it("leaves a type of the feature's own chain alone, and an escaped brace", () => {
    const root = defineSuite({ parameterTypes: [defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() })] });
    const orders = root.group("orders", {});
    orders.Given("a {size} \\{size} coffee", () => undefined);
    const built = createTreeEnvironment(request(root)) as unknown as Built;
    expect(convert(built, 0, "a small {size} coffee")).toEqual(["SMALL"]);
  });

  it("gives an alias a name no declared type has", () => {
    const root = defineSuite({ parameterTypes: [defineParameterType({ name: "size@1", regexp: /\d+/, transformer: (text) => Number(text) })] });
    const orders = root.group("orders", { parameterTypes: [defineParameterType({ name: "size", regexp: /small|large/, transformer: (text) => text.toUpperCase() })] });
    orders.Given("a {size} coffee", () => undefined);
    root.Given("a shelf of {size@1}", () => undefined);
    const built = createTreeEnvironment(request(root)) as unknown as Built;
    expect(convert(built, 0, "a large coffee")).toEqual(["LARGE"]);
    expect(convert(built, 1, "a shelf of 12")).toEqual([12]);
  });
});

describe("world.ensure with @autometa/assertions is.* and internal step context", () => {
  it("supports Jest-protocol asymmetric and property matchers inside world.ensure().toEqual()", async () => {
    const root = defineSuite({});
    root.Then("values match", ({ ensure }: any) => {
      ensure({ id: "abc", count: 2, tag: null }).toEqual({
        id: is.any(String),
        count: is.any(Number),
        tag: is.present(),
        missing: is.absent(),
        extra: is.ignored(),
      });
    });
    await build(root).steps[0]?.handler({});
  });

  it("matches property-aware undefined keys, built-in guards, and cycles identically to @autometa/assertions", async () => {
    const root = defineSuite({});
    root.Then("edge property-matcher semantics match assertions", ({ ensure }: any) => {
      ensure({ a: 1, extra: undefined }).toEqual({ a: is.present() });
      ensure({ a: 1 }).toEqual({ a: is.present(), missing: undefined });
      ensure({ p: null, optNull: null, ign: 123 }).toEqual({
        p: is.present(),
        abs: is.absent(),
        ign: is.ignored(),
        opt: is.optional(is.any(String)),
        optNull: is.nullable(is.any(String)),
      });

      const actual: Record<string, unknown> = { id: 1 };
      actual.self = actual;
      const expected: Record<string, unknown> = { id: is.present() };
      expected.self = expected;
      ensure(actual).toEqual(expected);
    });
    await build(root).steps[0]?.handler({});

    const nonObject = await failure(() =>
      (async () => {
        resetRegistry();
        const r = defineSuite({});
        r.Then("fails on Date", ({ ensure }: any) => {
          ensure(new Date(0)).toEqual({ missing: is.absent() });
        });
        await build(r).steps[0]?.handler({});
      })()
    );
    expect(nonObject.message).toContain("toEqual");

    const extraDefined = await failure(() =>
      (async () => {
        resetRegistry();
        const r = defineSuite({});
        r.Then("fails on extra defined", ({ ensure }: any) => {
          ensure({ a: 1, extra: 2 }).toEqual({ a: is.present() });
        });
        await build(r).steps[0]?.handler({});
      })()
    );
    expect(extraDefined.message).toContain("toEqual");

    const missingDefined = await failure(() =>
      (async () => {
        resetRegistry();
        const r = defineSuite({});
        r.Then("fails on missing defined", ({ ensure }: any) => {
          ensure({ a: 1 }).toEqual({ a: is.present(), req: 2 });
        });
        await build(r).steps[0]?.handler({});
      })()
    );
    expect(missingDefined.message).toContain("toEqual");
  });

  it("exposes docStringInfo and response phrase lookup across node and pack state via internal step context without symbol leaks", async () => {
    const orderPack = defineStepPack(
      "orders",
      { state: { order: response<{ status: number }>("Place Order") } },
      ({ When, state }) => {
        When("an order is placed", () => state.order.set({ status: 201 }));
      }
    );
    const root = defineSuite({
      state: { health: response<{ status: number }>("Check Health") },
      use: [orderPack],
    });
    const orders = root.group("orders");
    let seen: unknown;
    orders.When("health is checked", ({ state }: any) => {
      state.health = { status: 200 };
    });
    // The step reads the feature step's doc string through the internal context, so it declares one.
    root.Then("internal step context reads both phrases and docStringInfo", { docString: docStringOf() }, (world: Record<symbol, any>) => {
      expect(Object.getOwnPropertySymbols(world)).toEqual([]);
      expect(getStepContext(null)).toBeUndefined();
      const ctx = getStepContext(world);
      if (!ctx) throw new Error("expected step context");
      seen = {
        phrases: ctx.listResponsePhrases(),
        order: ctx.readResponseByPhrase("Place Order"),
        health: ctx.readResponseByPhrase("Check Health"),
        missing: ctx.readResponseByPhrase("Unknown"),
        doc: ctx.docStringInfo(),
      };
    });

    const built = build(orders);
    const raw = {};
    await built.steps[0]?.handler(raw);
    await built.steps[1]?.handler(raw);
    setStepDocstringInfo(raw, { content: '{"ok":true}', mediaType: "json" });
    await built.steps[2]?.handler(raw);
    expect(seen).toEqual({
      phrases: ["Check Health", "Place Order"],
      order: { value: { status: 201 }, phrase: "Place Order", slotName: "order", owner: "orders", isPack: true },
      health: { value: { status: 200 }, phrase: "Check Health", slotName: "health", owner: "root", isPack: false },
      missing: undefined,
      doc: { content: '{"ok":true}', mediaType: "json" },
    });
  });

  it("exposes assertionMode, fail(), and lazy-safe resolveFixture() on internal step context", async () => {
    let unrelatedBuilt = false;
    const hardRoot = defineSuite({
      fixtures({ fixture }) {
        return {
          asyncVal: fixture(async () => {
            await Promise.resolve();
            return "async-ok";
          }),
          unrelated: fixture(() => {
            unrelatedBuilt = true;
            return "unused";
          }),
        };
      },
    });
    hardRoot.Then("hard check and resolve", async (world: Record<symbol, any>) => {
      const ctx = getStepContext(world);
      if (!ctx) throw new Error("expected step context");
      expect(ctx.assertionMode).toBe("hard");
      const val = await ctx.resolveFixture("asyncVal", "app");
      expect(val).toBe("async-ok");
      expect(await ctx.resolveFixture("doesNotExist")).toBeUndefined();
      ctx.fail("hard boom");
    });
    const hardErr = await failure(() => build(hardRoot).steps[0]?.handler({}));
    expect(hardErr.message).toContain("hard boom");
    expect(hardErr).toBeInstanceOf(EnsureError);
    expect(unrelatedBuilt).toBe(false);

    resetRegistry();
    const softRoot = defineSuite({ assertions: { mode: "soft" } });
    softRoot.Then("soft failures collect", (world: Record<symbol, any>) => {
      const ctx = getStepContext(world);
      if (!ctx) throw new Error("expected step context");
      expect(ctx.assertionMode).toBe("soft");
      ctx.fail("first soft problem");
      ctx.fail("second soft problem");
    });
    const softErr = await failure(() => build(softRoot).steps[0]?.handler({}));
    expect(softErr.message).toContain("2 assertions failed");
    expect(softErr.message).toContain("first soft problem");
    expect(softErr.message).toContain("second soft problem");
  });
});
