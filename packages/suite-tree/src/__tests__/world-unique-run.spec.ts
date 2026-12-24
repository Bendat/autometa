/* eslint-disable turbo/no-undeclared-env-vars -- the host variables a worker is given are set by the host at run time, not build inputs */
import { clearRunIdentity, runIdentity, setRunIdentity } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, fixture, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { INTS_PER_WORKER, processNonce, resetUniqueValues } from "../unique-values";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The world's `unique` (scenario-scoped integers and ids) and `run` (the run's id and the worker's number), called the way
 * a host calls them: worlds over runner worlds (`{}`), one for each scenario.
 */

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
}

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

const failure = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

beforeEach(() => {
  resetRegistry();
  setRunIdentity({ id: "run0test0001", worker: 2 });
});
afterEach(async () => {
  clearRunIdentity();
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("unique", () => {
  it("makes an integer from 1 to 2^31 - 1, a new one each call without a name", async () => {
    const seen: number[] = [];
    const root = defineSuite({});
    root.Given("some orders", ({ unique }: any) => {
      for (let call = 0; call < 5; call += 1) seen.push(unique.int());
    });
    await build(root).steps[0]?.handler({});
    expect(new Set(seen).size).toBe(5);
    for (const value of seen) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(1);
      expect(value).toBeLessThan(2 ** 31);
    }
  });

  it("makes an id of the run, the worker and a count, a new one each call without a name", async () => {
    const seen: string[] = [];
    const root = defineSuite({});
    root.Given("some orders", ({ unique }: any) => {
      seen.push(unique.id(), unique.id());
    });
    await build(root).steps[0]?.handler({});
    expect(seen).toHaveLength(2);
    expect(seen[0]).toMatch(/^run0test0001-2-[0-9a-z]{9}-[0-9a-z]+$/u);
    expect(seen[1]).not.toBe(seen[0]);
  });

  it("gives a name the same value for the rest of the scenario, and a new one in the next scenario", async () => {
    const seen: Record<string, unknown[]> = { ids: [], ints: [] };
    const root = defineSuite({});
    root.Given("an order", ({ unique }: any) => {
      seen["ids"]?.push(unique.id("order"), unique.id("other"), unique.id("order"));
      seen["ints"]?.push(unique.int("order"), unique.int("order"));
    });
    const built = build(root);
    await built.steps[0]?.handler({});
    await built.steps[0]?.handler({});
    const [a1, b1, a2, a3, b3, a4] = seen["ids"] as string[];
    expect(a2).toBe(a1);
    expect(a1).not.toBe(b1);
    expect(a3).not.toBe(a1);
    expect(a4).toBe(a3);
    expect(b3).not.toBe(b1);
    const [i1, i2, i3, i4] = seen["ints"] as number[];
    expect(i2).toBe(i1);
    expect(i3).not.toBe(i1);
    expect(i4).toBe(i3);
  });

  it("keeps a name for the scenario across its steps and hooks, and the integer and the id of one name apart", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Before(({ unique }: any) => { seen.push(unique.id("order")); });
    root.Given("an order", ({ unique }: any) => { seen.push(unique.id("order"), unique.int("order"), unique.int("order")); });
    root.After(({ unique }: any) => { seen.push(unique.id("order")); });
    const built = build(root);
    const scenario = {};
    await (built.hooks[0] as Built["hooks"][number]).handler({ world: scenario });
    await built.steps[0]?.handler(scenario);
    for (const hook of built.hooks.slice(1)) await hook.handler({ world: scenario });
    const ids = seen.filter((value) => typeof value === "string");
    expect(new Set(ids).size).toBe(1);
    expect(seen.filter((value) => typeof value === "number")).toHaveLength(2);
  });

  it("is on a fixture's world at every scope but the run's", async () => {
    const seen: Record<string, unknown> = {};
    const root = defineSuite({
      fixtures: () => ({
        perScenario: fixture(({ unique }: any) => ({ id: unique.id("fixture") }), { scope: "scenario" }),
        perWorker: fixture((world: any) => { seen["worker"] = "unique" in world; return 1; }, { scope: "worker" }),
        perFeature: fixture((world: any) => { seen["feature"] = "unique" in world; return 1; }, { scope: "feature" }),
        perRun: fixture((world: any) => { seen["run"] = "unique" in world; return 1; }, { scope: "run" }),
      }),
    } as never);
    root.Given("a step", ({ app, unique }: any) => {
      seen["fixture"] = app.perScenario.id;
      seen["step"] = unique.id("fixture");
      void app.perWorker;
      void app.perFeature;
      void app.perRun;
    });
    await build(root).steps[0]?.handler({});
    expect(seen["fixture"]).toBe(seen["step"]);
    expect(seen["worker"]).toBe(true);
    expect(seen["feature"]).toBe(true);
    expect(seen["run"]).toBe(false);
  });

  it("refuses a name that is not a text, with AM2502", async () => {
    const root = defineSuite({});
    const errors: SuiteTreeError[] = [];
    root.Given("an order", ({ unique }: any) => {
      for (const name of ["", "  ", 5, null, {}]) {
        errors.push(failure(() => unique.id(name)), failure(() => unique.int(name)));
      }
    });
    await build(root).steps[0]?.handler({});
    expect(errors).toHaveLength(10);
    for (const error of errors) {
      expect(error.code).toBe("AM2502");
      expect(error.message).toMatch(/unique\.(id|int)\(name\)/u);
    }
  });

  // Heavy, synchronous work: Vitest 4 counts that against the test's timeout, and under coverage it passes 5 s on CI.
  it("refuses the integer after the worker's range, with AM2536, and the count goes on for ids", async () => {
    setRunIdentity({ id: "run0test0002", worker: 3 });
    const root = defineSuite({});
    let error: SuiteTreeError | undefined;
    let id = "";
    root.Given("an order", ({ unique }: any) => {
      // The process has made every integer of its range already.
      for (let call = 0; call < INTS_PER_WORKER; call += 1) unique.int();
      error = failure(() => unique.int());
      id = unique.id();
    });
    await build(root).steps[0]?.handler({});
    expect(error?.code).toBe("AM2536");
    expect(id).toBe(`run0test0002-3-${processNonce()}-0`);
  }, 60_000);
});

describe("unique, in a process that is not a worker the run forked", () => {
  const withHostWorker = async (body: () => Promise<void>): Promise<void> => {
    clearRunIdentity();
    process.env["AUTOMETA_RUN_ID"] = "recycledrun1";
    process.env["TEST_WORKER_INDEX"] = "2";
    try {
      await body();
    } finally {
      delete process.env["AUTOMETA_RUN_ID"];
      delete process.env["TEST_WORKER_INDEX"];
    }
  };

  /** One worker process's life: it counts from nothing, takes the host's worker number and makes a few values. */
  const lifeOfAWorker = async (): Promise<{ ids: string[]; ints: number[] }> => {
    resetUniqueValues();
    const root = defineSuite({});
    const made: { ids: string[]; ints: number[] } = { ids: [], ints: [] };
    root.Given("an order", ({ unique }: any) => {
      for (let call = 0; call < 5; call += 1) made.ids.push(unique.id());
      for (let call = 0; call < 5; call += 1) made.ints.push(unique.int());
    });
    await build(root).steps[0]?.handler({});
    return made;
  };

  it("makes ids that a worker recycled under the same number did not make, and integers from another place of its stretch", async () => {
    await withHostWorker(async () => {
      const lives: { ids: string[]; ints: number[] }[] = [];
      for (let life = 0; life < 20; life += 1) {
        resetRegistry();
        lives.push(await lifeOfAWorker());
      }
      const ids = lives.flatMap((life) => life.ids);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^recycledrun1-2-[0-9a-z]{9}-[0-9a-z]+$/u);
      expect(new Set(lives.map((life) => life.ints[0])).size).toBeGreaterThan(15);
    });
  });

  it("starts at the beginning of the stretch in a worker the command forked, which it knows is new", async () => {
    clearRunIdentity();
    process.env["AUTOMETA_RUN_ID"] = "recycledrun2";
    process.env["AUTOMETA_WORKER"] = "2";
    try {
      const first = await lifeOfAWorker();
      expect(first.ids[0]).toBe(`recycledrun2-2-${processNonce()}-0`);
      resetRegistry();
      const second = await lifeOfAWorker();
      expect(second.ints).toEqual(first.ints);
    } finally {
      delete process.env["AUTOMETA_RUN_ID"];
      delete process.env["AUTOMETA_WORKER"];
    }
  });
});

describe("run", () => {
  it("has the run's id and the worker's number, in a step", async () => {
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("a step", ({ run }: any) => { seen.push(run.id, run.worker, run); });
    await build(root).steps[0]?.handler({});
    expect(seen[0]).toBe("run0test0001");
    expect(seen[1]).toBe(2);
    expect(seen[2]).toEqual({ id: "run0test0001", worker: 2 });
  });

  it("is read-only and frozen", async () => {
    const root = defineSuite({});
    let frozen = false;
    let refused = false;
    root.Given("a step", ({ run }: any) => {
      frozen = Object.isFrozen(run);
      try {
        "use strict";
        (run as { id: string }).id = "other";
      } catch {
        refused = true;
      }
    });
    await build(root).steps[0]?.handler({});
    expect(frozen).toBe(true);
    expect(refused).toBe(true);
    expect(runIdentity().id).toBe("run0test0001");
  });

  it("is there for run setup: a BeforeRun hook and a run fixture, a worker's hook and fixture, a feature's and a scenario's", async () => {
    const seen: Record<string, unknown> = {};
    const root = defineSuite({
      fixtures: () => ({
        ofRun: fixture(({ run }: any) => { seen["runFixture"] = run.id; return { id: run.id }; }, { scope: "run" }),
        ofWorker: fixture(({ run }: any) => { seen["workerFixture"] = run.worker; return 1; }, { scope: "worker" }),
        ofFeature: fixture(({ run }: any) => { seen["featureFixture"] = run.id; return 1; }, { scope: "feature" }),
      }),
    } as never);
    root.BeforeRun(({ run }: any) => { seen["BeforeRun"] = run.id; });
    root.BeforeAll(({ run }: any) => { seen["BeforeAll"] = run.worker; });
    root.BeforeFeature(({ run }: any) => { seen["BeforeFeature"] = run.id; });
    root.Given("a step", ({ app, run }: any) => {
      seen["step"] = run.id;
      void app.ofRun;
      void app.ofWorker;
      void app.ofFeature;
    });
    const built = build(root);
    for (const hook of built.hooks) await hook.handler({ world: {} });
    await built.steps[0]?.handler({});
    expect(seen).toEqual({
      BeforeRun: "run0test0001",
      BeforeAll: 2,
      BeforeFeature: "run0test0001",
      step: "run0test0001",
      runFixture: "run0test0001",
      workerFixture: 2,
      featureFixture: "run0test0001",
    });
  });

  it("reads the environment's id and worker when nothing was set", async () => {
    clearRunIdentity();
    process.env["AUTOMETA_RUN_ID"] = "fromenv12345";
    process.env["AUTOMETA_WORKER"] = "6";
    try {
      const root = defineSuite({});
      let seen: unknown;
      root.Given("a step", ({ run }: any) => { seen = { ...run }; });
      await build(root).steps[0]?.handler({});
      expect(seen).toEqual({ id: "fromenv12345", worker: 6 });
    } finally {
      delete process.env["AUTOMETA_RUN_ID"];
      delete process.env["AUTOMETA_WORKER"];
    }
  });
});

describe("the names", () => {
  it("unique and run are reserved: a fixture of either name is refused with AM2511", async () => {
    for (const name of ["unique", "run"]) {
      let error: SuiteTreeError | undefined;
      try {
        const root = defineSuite({ fixtures: () => ({ [name]: fixture(() => 1) }) } as never);
        build(root);
      } catch (thrown) {
        error = thrown as SuiteTreeError;
      }
      expect(error?.code, name).toBe("AM2511");
      expect(error?.message, name).toContain("built-in name of the world");
    }
  });
});
