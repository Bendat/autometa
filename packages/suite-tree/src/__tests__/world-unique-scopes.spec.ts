import { clearRunIdentity, setRunIdentity } from "@autometa/env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, fixture, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { resetUniqueValues } from "../unique-values";
import { chainOf, runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** `unique` on the worlds of the feature, rule and worker scopes (D-205): names last as long as the world they were asked on. */

const FEATURE = `Feature: Cafe
  Scenario: a
    Given a step
  Scenario: b
    Given a step
`;

const RULES = `Feature: Cafe
  Rule: one
    Scenario: a
      Given a step
  Rule: two
    Scenario: b
      Given a step
`;

const build = (root: unknown, uri: string) => {
  const meta = readNode(root) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: uri, tags: [], uri },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as {
    readonly steps: readonly { readonly handler: (world: unknown) => unknown }[];
    readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
  };
};

const endWorker = (): Promise<void> => endEpoch(epochOf()).catch(() => undefined);

beforeEach(() => {
  resetRegistry();
  resetUniqueValues();
  setRunIdentity({ id: "run0scopes01", worker: 1 });
});
afterEach(async () => {
  clearRunIdentity();
  await endWorker();
});

const named = (unique: any): { id: string; int: number } => ({ id: unique.id("order"), int: unique.int("order") });

/** A suite that records what each scope reads for the name `order`, and two unnamed ids. */
const recording = () => {
  const seen = { worker: [] as unknown[], feature: [] as unknown[], scenario: [] as unknown[], fresh: [] as string[] };
  const root = defineSuite({
    fixtures: () => ({
      ofWorker: fixture(({ unique }: any) => {
        seen.worker.push(named(unique));
        seen.fresh.push(unique.id(), unique.id());
        return 1;
      }, { scope: "worker" }),
      ofFeature: fixture(({ unique }: any) => {
        seen.feature.push(named(unique));
        seen.fresh.push(unique.id(), unique.id());
        return 1;
      }, { scope: "feature" }),
    }),
  } as never);
  root.Given("a step", ({ app, unique }: any) => {
    void app.ofWorker;
    void app.ofFeature;
    seen.scenario.push(named(unique));
  });
  return { root, seen };
};

describe("unique on a feature world", () => {
  it("is there for a feature-scoped fixture, and a name is one value for the feature, in its fixtures and hooks", async () => {
    const { root, seen } = recording();
    root.BeforeFeature(({ unique }: any) => { seen.feature.push(named(unique)); });
    root.AfterFeature(({ unique }: any) => { seen.feature.push(named(unique)); });
    expect(await runFeature(root, FEATURE)).toEqual([]);
    expect(seen.feature).toHaveLength(3);
    expect(new Set(seen.feature.map((value) => JSON.stringify(value))).size).toBe(1);
  });

  it("starts its names again when the feature runs again", async () => {
    const seen: string[] = [];
    const root = defineSuite({});
    root.BeforeFeature(({ unique }: any) => { seen.push(unique.id("order")); });
    root.Given("a step", () => undefined);
    await runFeature(root, FEATURE);
    await runFeature(root, FEATURE);
    expect(new Set(seen).size).toBe(2);
  });
});

describe("unique on a rule's world", () => {
  it("holds a name from BeforeRule to AfterRule, apart from the feature's and from the next rule's", async () => {
    const rules: string[] = [];
    const features: string[] = [];
    const root = defineSuite({});
    root.BeforeFeature(({ unique }: any) => { features.push(unique.id("order")); });
    root.BeforeRule(({ unique }: any) => { rules.push(unique.id("order")); });
    root.AfterRule(({ unique }: any) => { rules.push(unique.id("order")); });
    root.Given("a step", () => undefined);
    expect(await runFeature(root, RULES)).toEqual([]);
    const [one, oneAgain, two, twoAgain] = rules;
    expect(oneAgain).toBe(one);
    expect(twoAgain).toBe(two);
    expect(new Set([one, two, features[0]]).size).toBe(3);
  });
});

describe("unique on a worker world", () => {
  it("is there for a worker-scoped fixture and BeforeAll, and a name is one value for the worker, across features", async () => {
    const { root, seen } = recording();
    root.BeforeAll(({ unique }: any) => { seen.worker.push(named(unique)); });
    // Two features of one worker: built as a host builds them, with no host end between them.
    const one = build(root, "features/one.feature");
    const two = build(root, "features/two.feature");
    for (const feature of [one, two]) {
      for (const hook of feature.hooks) await hook.handler({ world: {} });
      await feature.steps[0]?.handler({});
    }
    // BeforeAll and the fixture ran once each, and both features' names are their own.
    expect(seen.worker).toHaveLength(2);
    expect(seen.worker[1]).toEqual(seen.worker[0]);
    expect(seen.feature).toHaveLength(2);
    expect(seen.feature[1]).not.toEqual(seen.feature[0]);
  });

  it("starts its names again with a new worker scope", async () => {
    const { root, seen } = recording();
    await runFeature(root, FEATURE);
    await endWorker();
    await runFeature(root, FEATURE);
    expect(seen.worker).toHaveLength(2);
    expect(seen.worker[1]).not.toEqual(seen.worker[0]);
  });
});

describe("unique across scopes and workers", () => {
  it("gives each scope its own names, and each scenario its own", async () => {
    const { root, seen } = recording();
    await runFeature(root, FEATURE);
    const all = [...seen.worker, ...seen.feature, ...seen.scenario] as { id: string; int: number }[];
    expect(all).toHaveLength(4);
    expect(new Set(all.map((value) => value.id)).size).toBe(4);
    expect(new Set(all.map((value) => value.int)).size).toBe(4);
    expect(new Set(seen.fresh).size).toBe(4);
  });

  it("makes no value twice in two workers of a run", async () => {
    const made: { id: string; int: number }[] = [];
    for (const worker of [1, 2]) {
      await endWorker();
      resetRegistry();
      resetUniqueValues();
      setRunIdentity({ id: "run0scopes01", worker });
      const { root, seen } = recording();
      await runFeature(root, FEATURE);
      made.push(...([...seen.worker, ...seen.feature, ...seen.scenario] as { id: string; int: number }[]));
    }
    expect(made).toHaveLength(8);
    expect(new Set(made.map((value) => value.id)).size).toBe(8);
    expect(new Set(made.map((value) => value.int)).size).toBe(8);
  });
});
