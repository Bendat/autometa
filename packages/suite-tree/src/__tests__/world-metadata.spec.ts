import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets, defineEnv, e } from "@autometa/env";
import { setStepMetadata, type HookLifecycleMetadata, type StepRuntimeMetadata } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SuiteTreeError, defineSuite, fixture, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import type { EnvContext, EnvironmentRequest, HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What a world says about where it is (feature, Examples row, step keyword and line) and how things went (the status
 * and error of a step in `AfterStep`, of a scenario in `After`). The executor tells a hook through its context's
 * `metadata`, and a step through the runtime metadata of the step; these cases hand over what it hands over.
 */

const FEATURE = { name: "Orders", tags: ["@shop", "@slow"], uri: "features/shop/orders.feature" };

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown; metadata?: HookLifecycleMetadata }) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown, feature: EnvironmentRequest["feature"] = FEATURE): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature,
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};

/** The hook of a kind, in the order the registrations were made (the tree's own bookkeeping hooks are not among them). */
const hookNamed = (built: Built, position: number) => built.hooks[position] as Built["hooks"][number];

const stepRuntime = (keyword: string, line: number, extra: Partial<StepRuntimeMetadata> = {}): StepRuntimeMetadata => ({
  step: { keyword, text: "a cup", source: { file: "features/shop/orders.feature", line } },
  ...extra,
});

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("feature", () => {
  it("is read in a step, in Before, in AfterStep, in BeforeFeature and in a feature-scoped fixture", async () => {
    const seen: Record<string, unknown> = {};
    const root = defineSuite({
      fixtures: () => ({ shelf: fixture(({ feature }: any) => ({ ...feature }), { scope: "feature" }) }),
    } as never);
    root.BeforeFeature(({ feature }: any) => { seen["BeforeFeature"] = feature; });
    root.Before(({ feature }: any) => { seen["Before"] = feature; });
    root.AfterStep(({ feature }: any) => { seen["AfterStep"] = feature; });
    root.Given("a shelf", ({ feature, app }: any) => { seen["step"] = feature; seen["fixture"] = app.shelf; });
    const built = build(root);
    await hookNamed(built, 0).handler({ world: {} });
    const scenario = {};
    await hookNamed(built, 1).handler({ world: scenario });
    await built.steps[0]?.handler(scenario);
    await hookNamed(built, 2).handler({ world: scenario });
    for (const place of ["BeforeFeature", "Before", "AfterStep", "step", "fixture"]) {
      expect(seen[place], place).toEqual(FEATURE);
    }
  });

  it("is not on a worker-scoped or run-scoped world", async () => {
    const seen: Record<string, unknown> = {};
    const root = defineSuite({
      fixtures: () => ({
        perWorker: fixture((world: any) => { seen["worker"] = "feature" in world; return 1; }, { scope: "worker" }),
        perRun: fixture((world: any) => { seen["run"] = "feature" in world; return 1; }, { scope: "run" }),
      }),
    } as never);
    root.Given("both", ({ app }: any) => { void [app.perWorker, app.perRun]; });
    await build(root).steps[0]?.handler({});
    expect(seen).toEqual({ worker: false, run: false });
  });

  it("has a uri with `/` between folders, whatever the platform wrote", async () => {
    const root = defineSuite({});
    let uri = "";
    root.Given("a path", ({ feature }: any) => { uri = feature.uri; });
    await build(root, { ...FEATURE, uri: "features\\shop\\orders.feature" }).steps[0]?.handler({});
    expect(uri).toBe("features/shop/orders.feature");
  });

  it("is read-only: the object and its tags are frozen", async () => {
    const root = defineSuite({});
    root.Given("an edit", ({ feature }: any) => {
      expect(feature.name).toBe("Orders");
      expect(() => { feature.name = "other"; }).toThrow(TypeError);
      expect(() => { feature.tags.push("@x"); }).toThrow(TypeError);
    });
    await build(root).steps[0]?.handler({});
  });
});

describe("scenario.example", () => {
  it("is the index and the cells of an outline row, in a step and in a hook, and absent for a plain scenario", async () => {
    const seen: Record<string, unknown> = {};
    const root = defineSuite({});
    root.Before(({ scenario }: any) => { seen["Before"] = scenario.example; });
    root.Given("a size", ({ scenario }: any) => { seen["step"] = scenario.example; });
    const built = build(root);
    const row = { index: 1, values: { size: "large", shots: "3" } };

    await hookNamed(built, 0).handler({ world: {}, metadata: { targetScope: { id: "s", kind: "scenario" }, scenario: { id: "x", name: "n", type: "example", tags: [], qualifiedName: "q", example: row } } });
    const world = {};
    setStepMetadata(world, stepRuntime("Given ", 4, { example: { name: "Sizes", index: 1, values: row.values } }));
    await built.steps[0]?.handler(world);
    expect(seen["Before"]).toEqual(row);
    expect(seen["step"]).toEqual(row);

    seen["Before"] = "unset";
    seen["step"] = "unset";
    await hookNamed(built, 0).handler({ world: {}, metadata: { targetScope: { id: "s", kind: "scenario" }, scenario: { id: "x", name: "n", type: "scenario", tags: [], qualifiedName: "q" } } });
    await built.steps[0]?.handler({});
    expect(seen["Before"]).toBeUndefined();
    expect(seen["step"]).toBeUndefined();
  });

  it("is not a key at all on a plain scenario, so spreading it does not invent one", async () => {
    const root = defineSuite({});
    let info: object = {};
    root.Given("a plain one", ({ scenario }: any) => { info = scenario; });
    await build(root).steps[0]?.handler({});
    expect(Object.keys(info)).toEqual(["name", "tags", "startedAt"]);
  });
});

describe("step.keyword and step.line", () => {
  const read = async (keyword: string, line: number): Promise<{ keyword: string; type: string; line: number; text: string }> => {
    resetRegistry();
    const root = defineSuite({});
    let info: any;
    root.Given("a cup", ({ step }: any) => { info = step; });
    const world = {};
    setStepMetadata(world, stepRuntime(keyword, line));
    await build(root).steps[0]?.handler(world);
    return info;
  };

  it("is the word as written, trimmed: And, But, * and a dialect's own", async () => {
    // This metadata says no type, as a runtime older than `step.type` would not: it is "unknown".
    expect(await read("Given ", 5)).toEqual({ keyword: "Given", type: "unknown", line: 5, text: "a cup" });
    expect(await read("And ", 6)).toMatchObject({ keyword: "And", line: 6 });
    expect(await read("But ", 7)).toMatchObject({ keyword: "But" });
    expect(await read("* ", 8)).toMatchObject({ keyword: "*" });
    expect(await read("Dado ", 9)).toMatchObject({ keyword: "Dado" });
  });

  it("has the keyword and line in BeforeStep, from what the executor tells the hook", async () => {
    const root = defineSuite({});
    let info: any;
    root.BeforeStep(({ step }: any) => { info = step; });
    await hookNamed(build(root), 0).handler({
      world: {},
      metadata: { targetScope: { id: "s", kind: "scenario" }, step: { index: 2, keyword: "When ", type: "action", text: "a cup", line: 12 } },
    });
    expect(info).toEqual({ keyword: "When", type: "action", text: "a cup", line: 12 });
  });

  it("is on the world of a step a pack registers, as on any step", async () => {
    const { defineStepPack } = await import("../index");
    const pack = defineStepPack("cups", {}, ({ Given }) => {
      Given("a pack cup", ({ step }: any) => { info = step; });
    });
    let info: any;
    const root = defineSuite({ use: [pack] } as never);
    const world = {};
    setStepMetadata(world, { step: { keyword: "And ", text: "a pack cup", source: { line: 21 } } });
    await build(root).steps[0]?.handler(world);
    expect(info).toMatchObject({ keyword: "And", line: 21 });
  });
});

describe("AfterStep", () => {
  const afterStep = async (step: NonNullable<HookLifecycleMetadata["step"]>): Promise<any> => {
    resetRegistry();
    const root = defineSuite({});
    let seen: any;
    root.AfterStep(({ step: outcome }: any) => { seen = outcome; });
    await hookNamed(build(root), 0).handler({ world: {}, metadata: { targetScope: { id: "s", kind: "scenario" }, step } });
    return seen;
  };

  it("is told a step passed, with no error", async () => {
    const seen = await afterStep({ index: 0, keyword: "Given ", type: "context", text: "a cup", line: 3, status: "passed" });
    expect(seen).toEqual({ text: "a cup", keyword: "Given", type: "context", line: 3, status: "passed" });
    expect(seen).not.toHaveProperty("error");
  });

  it("is told a step failed, with the error as it was thrown", async () => {
    const boom = new Error("the cup broke");
    const seen = await afterStep({ index: 0, keyword: "Then ", text: "a cup", line: 4, status: "failed", error: boom });
    expect(seen.status).toBe("failed");
    expect(seen.error).toBe(boom);
  });

  it("is told a step that called skip is pending", async () => {
    const seen = await afterStep({ index: 0, keyword: "Then ", text: "a cup", line: 4, status: "skipped" });
    expect(seen.status).toBe("pending");
    expect(seen).not.toHaveProperty("error");
  });

  it("is the only step hook with a status: BeforeStep and a step have none, though the context holds one", async () => {
    const root = defineSuite({});
    const seen: Record<string, any> = {};
    root.BeforeStep(({ step }: any) => { seen["BeforeStep"] = step; });
    root.Given("a cup", ({ step }: any) => { seen["step"] = step; });
    const built = build(root);
    const metadata = { targetScope: { id: "s", kind: "scenario" }, step: { index: 0, keyword: "Given ", text: "a cup", line: 1, status: "passed", error: new Error("x") } } as HookLifecycleMetadata;
    await hookNamed(built, 0).handler({ world: {}, metadata });
    const world = {};
    setStepMetadata(world, stepRuntime("Given ", 1));
    await built.steps[0]?.handler(world);
    for (const place of ["BeforeStep", "step"]) {
      expect(seen[place], place).not.toHaveProperty("status");
      expect(seen[place], place).not.toHaveProperty("error");
    }
  });
});

describe("scenario.startedAt", () => {
  it("is when the scenario's first hook or step began: one moment for all of them, another for the next scenario", async () => {
    const seen: Date[] = [];
    const root = defineSuite({});
    root.Before(({ scenario }: any) => { seen.push(scenario.startedAt); });
    root.Given("a shelf", async ({ scenario }: any) => { seen.push(scenario.startedAt); });
    const built = build(root);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-05-01T10:00:00.000Z"));
      const first = {};
      await hookNamed(built, 0).handler({ world: first });
      vi.setSystemTime(new Date("2026-05-01T10:00:05.000Z"));
      await built.steps[0]?.handler(first);
      // A scenario with no hook begins at its first step, before the step's body runs.
      await built.steps[0]?.handler({});
    } finally {
      vi.useRealTimers();
    }

    expect(seen.map((at) => at.toISOString())).toEqual(["2026-05-01T10:00:00.000Z", "2026-05-01T10:00:00.000Z", "2026-05-01T10:00:05.000Z"]);
  });

  it("is a new Date each time `scenario` is read, so a step that changes one changes nothing", async () => {
    const root = defineSuite({});
    let second = 0;
    root.Given("a shelf", (world: any) => {
      world.scenario.startedAt.setTime(0);
      second = world.scenario.startedAt.getTime();
    });
    await build(root).steps[0]?.handler({});
    expect(second).toBeGreaterThan(0);
  });
});

describe("After", () => {
  const after = async (scenario: Partial<NonNullable<HookLifecycleMetadata["scenario"]>>, hook: "After" | "Before" = "After"): Promise<any> => {
    resetRegistry();
    const root = defineSuite({});
    let seen: any;
    root[hook](({ scenario: info }: any) => { seen = info; });
    const base = { id: "x", name: "A scenario", type: "scenario", tags: ["@a"], qualifiedName: "q" };
    await hookNamed(build(root), 0).handler({ world: {}, metadata: { targetScope: { id: "s", kind: "scenario" }, scenario: { ...base, ...scenario } as never } });
    return seen;
  };

  it("is told a scenario passed", async () => {
    const seen = await after({ status: "passed" });
    expect(seen).toEqual({ name: "A scenario", tags: ["@a"], status: "passed", startedAt: expect.any(Date) });
  });

  it("is told what a failed scenario threw: a failed step, or a Before hook", async () => {
    const boom = new Error("warm-up failed");
    const seen = await after({ status: "failed", error: boom });
    expect(seen.status).toBe("failed");
    expect(seen.error).toBe(boom);
  });

  it.each([
    ["a string", "the cup broke"],
    ["a plain object", { code: "E_CUP", detail: { where: "shelf" } }],
  ])("is told %s a scenario threw as exactly that value, not an Error made from it", async (_label, thrown) => {
    const seen = await after({ status: "failed", error: thrown });
    expect(seen.status).toBe("failed");
    expect(seen.error).toBe(thrown);
  });

  it("is told a scenario that skipped itself is pending", async () => {
    expect((await after({ status: "pending" })).status).toBe("pending");
  });

  it("gives the same answer to every After hook: each reads what the executor fixed before the first ran", async () => {
    resetRegistry();
    const root = defineSuite({});
    const statuses: unknown[] = [];
    root.After({ order: 1 }, ({ scenario }: any) => { statuses.push(scenario.status); throw new Error("clean-up failed"); });
    root.After({ order: 2 }, ({ scenario }: any) => { statuses.push(scenario.status); });
    const built = build(root);
    const metadata = { targetScope: { id: "s", kind: "scenario" }, scenario: { id: "x", name: "n", type: "scenario", tags: [], qualifiedName: "q", status: "passed" } } as HookLifecycleMetadata;
    await expect(Promise.resolve(hookNamed(built, 0).handler({ world: {}, metadata }))).rejects.toThrow("clean-up failed");
    await hookNamed(built, 1).handler({ world: {}, metadata });
    expect(statuses).toEqual(["passed", "passed"]);
  });

  it("is the only scenario hook with a status: Before has none, though the context holds one", async () => {
    const seen = await after({ status: "failed", error: new Error("x") }, "Before");
    expect(seen).not.toHaveProperty("status");
    expect(seen).not.toHaveProperty("error");
    expect(seen.name).toBe("A scenario");
  });
});

describe("the error of a step or a scenario", () => {
  const SECRET = "hunter2hunter2";
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "tree-metadata-"));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, ".env"), `TOKEN=${SECRET}`);
    getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip" } as EnvContext;
    clearSecrets();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    clearSecrets();
  });

  it("is the thrown value as it is in the hook, and masked in the error the hook throws on", async () => {
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }) } as never);
    let held: unknown;
    root.AfterStep(({ step, env }: any) => {
      held = step.error;
      // The hook reports the failure by throwing it again, with the secret in the message.
      throw new Error(`${(step.error as Error).message} (token ${env.TOKEN})`);
    });
    const thrown = new Error(`login failed for ${SECRET}`);
    const run = async (): Promise<Error> => {
      try {
        await hookNamed(build(root), 0).handler({
          world: {},
          metadata: { targetScope: { id: "s", kind: "scenario" }, step: { index: 0, keyword: "Given ", text: "x", line: 1, status: "failed", error: thrown } },
        });
      } catch (error) {
        return error as Error;
      }
      throw new Error("expected a failure");
    };
    const error = await run();
    // In process the hook holds the value itself, unredacted: that is the decision.
    expect(held).toBe(thrown);
    expect((held as Error).message).toContain(SECRET);
    // What leaves the hook goes through the redactor.
    expect(error.message).not.toContain(SECRET);
    expect(error.stack ?? "").not.toContain(SECRET);
  });
});

describe("which members a world has (D-108)", () => {
  const members = ["state", "scenario", "step", "attach", "skip", "table", "docString", "feature", "log", "ready", "cleanup", "signal"] as const;
  const has = (world: any): string => members.filter((name) => name in world).join(" ");
  /** The hooks of the built environment, as the plan has them: `beforeFeature` and the like, with their handlers. */
  const planHooks = (built: Built): { type: string; handler: (context: unknown) => unknown }[] =>
    Array.from((built.environment["getPlan"]() as { hooksById: Map<string, { type: string; handler: (context: unknown) => unknown }> }).hooksById.values());
  /** The error code a call throws, or what it threw, when it does not throw a tree error. */
  const say = (run: () => unknown): unknown => {
    try {
      return run();
    } catch (error) {
      return error instanceof SuiteTreeError ? error.code : `threw ${(error as Error).name}`;
    }
  };

  it("a worker-scoped fixture's world has no scenario, step, attach, skip, table or docString, and no feature; state is AM2510", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({
      fixtures: ({ fixture }: any) => ({
        report: fixture((world: any) => ({ has: has(world), state: say(() => world.state), keys: Object.keys(world).sort().join(" ") }), { scope: "worker" }),
        wide: fixture((world: any) => has(world), { scope: "run" }),
        perFeature: fixture((world: any) => has(world), { scope: "feature" }),
      }),
    } as never);
    root.When("they are read", ({ app }: any) => { seen.push(app.report.has, app.report.state, app.report.keys, app.wide, app.perFeature); });
    const built = build(root);
    await built.steps[0]?.handler({});
    expect(seen).toEqual([
      "state log ready cleanup signal",
      "AM2510",
      "cleanup ensure is log ready run signal state unique",
      "state log ready cleanup signal",
      "state feature log ready cleanup signal",
    ]);
  });

  it("a scenario-scoped fixture's world has scenario, attach and skip, and no step, table or docString", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({ fixtures: () => ({ note: (world: any) => ({ has: has(world), name: typeof world.scenario.name }) }) } as never);
    root.When("the note is read", ({ app }: any) => { seen.push(app.note.has, app.note.name); });
    const built = build(root);
    await built.steps[0]?.handler({});
    expect(seen).toEqual(["state scenario attach skip feature log ready cleanup signal", "string"]);
  });

  it("a BeforeAll hook's and a BeforeFeature hook's worlds have the members of their scope", async () => {
    const seen: unknown[] = [];
    const root: any = defineSuite({});
    root.BeforeAll((world: any) => { seen.push(`BeforeAll: ${has(world)}`); });
    root.BeforeFeature((world: any) => { seen.push(`BeforeFeature: ${has(world)}`); });
    const built = build(root);
    for (const hook of planHooks(built).filter((entry) => entry.type === "beforeFeature")) {
      await hook.handler({ world: {} });
    }
    expect(seen).toEqual(["BeforeAll: state log ready cleanup signal", "BeforeFeature: state feature log ready cleanup signal"]);
  });

  it("a step's world is unchanged, and a Before hook's is the step's object (so it has step, table and docString, which its type leaves off)", async () => {
    const seen: unknown[] = [];
    const worlds: unknown[] = [];
    const root: any = defineSuite({});
    root.Before(function (this: unknown, world: any) { worlds.push(this); seen.push(has(world), world.step.text); });
    root.When("a step", function (this: unknown, world: any) { worlds.push(this); seen.push(has(world)); });
    const built = build(root);
    const raw = {};
    await hookNamed(built, 0).handler({ world: raw });
    await built.steps[0]?.handler(raw);
    const all = "state scenario step attach skip table docString feature log ready cleanup signal";
    expect(seen).toEqual([all, "", all]);
    expect(worlds[0]).toBe(worlds[1]);
  });
});
