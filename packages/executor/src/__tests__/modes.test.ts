import { describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { resolveModeFromTags, selectSuiteByMode, selectTestByMode } from "../modes";
import type { SuiteFn, TestFn } from "../types";

describe("resolveModeFromTags", () => {
  it("keeps explicit mode overrides", () => {
    const mode = resolveModeFromTags("only", ["@concurrent"]);
    expect(mode).toBe("only");
  });

  it("derives concurrent mode from tags", () => {
    const mode = resolveModeFromTags("default", ["@Concurrent"]);
    expect(mode).toBe("concurrent");
  });

  it("derives sequential mode from tags", () => {
    const mode = resolveModeFromTags("default", ["@sequential"]);
    expect(mode).toBe("sequential");
  });

  it("falls back to default when no known tags are present", () => {
    const mode = resolveModeFromTags("default", ["@fast"]);
    expect(mode).toBe("default");
  });

  it.each(["@failing", "@fails", "@Failing", "fails"])("reads %s as a plain tag: the mode stays default", (tag) => {
    expect(resolveModeFromTags("default", [tag])).toBe("default");
  });
});

describe("the failing and fails tags are plain tags (D-130)", () => {
  const featureWith = (tags: string[], steps: SimpleStep[]): SimpleFeature => ({
    id: "feature-1",
    keyword: "Feature",
    language: "en",
    name: "Payments",
    uri: "features/pay.feature",
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "Declined card",
        description: "",
        tags,
        steps,
        location: { line: 3, column: 1 },
      },
    ],
    comments: [],
    location: { line: 1, column: 1 },
  });

  /** Registers a one-scenario feature whose one step runs `body`, and returns the host test handlers it registered. */
  function registerScenario(tags: string[], body: () => void): Array<() => Promise<void>> {
    const scopes = createScopes<object>();
    scopes.feature("Payments", () => {
      scopes.scenario("Declined card", () => {
        scopes.when("the card is declined", body);
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({
      feature: featureWith(tags, [{ id: "s1", keyword: "When", text: "the card is declined", location: { line: 4, column: 1 } }]),
      adapter,
    });
    const tests: Array<() => Promise<void>> = [];
    const runtime = {
      suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
      test: Object.assign((_title: string, handler: () => Promise<void>) => tests.push(handler), { skip: vi.fn(), only: vi.fn() }),
      beforeAll: vi.fn(),
      afterAll: vi.fn(),
      beforeEach: vi.fn(),
      afterEach: vi.fn(),
      currentTestName: vi.fn(),
    } as unknown as Parameters<typeof registerFeaturePlan>[0]["runtime"];
    registerFeaturePlan({ plan, adapter, runtime, config: { test: {} } as ExecutorConfig });
    return tests;
  }

  it.each(["@failing", "@fails"])("a scenario tagged %s fails its host test when its step fails", async (tag) => {
    const tests = registerScenario([tag], () => {
      throw new Error("the card was declined");
    });

    expect(tests).toHaveLength(1);
    await expect(tests[0]?.()).rejects.toThrow("the card was declined");
  });

  it("a scenario tagged @failing that passes passes its host test", async () => {
    const tests = registerScenario(["@failing"], () => undefined);

    await expect(tests[0]?.()).resolves.toBeUndefined();
  });
});

describe("selectSuiteByMode", () => {
  it("prefers concurrent suite implementation when available", () => {
    const base = vi.fn();
    const concurrent = vi.fn();
    const suite = base as unknown as SuiteFn;
    suite.skip = base as unknown as SuiteFn;
    suite.only = base as unknown as SuiteFn;
    suite.concurrent = concurrent as unknown as SuiteFn;

    const selected = selectSuiteByMode(suite, "concurrent");
    expect(selected).toBe(suite.concurrent);
  });
});

describe("selectTestByMode", () => {
  function createTestStub(): { test: TestFn } {
    const impl = vi.fn();

    const test = impl as unknown as TestFn;
    test.skip = impl as unknown as TestFn;
    test.only = impl as unknown as TestFn;

    return { test };
  }

  it("prefers concurrent variant when available", () => {
    const { test } = createTestStub();
    const concurrent = vi.fn();
    test.concurrent = concurrent as unknown as TestFn;

    const selected = selectTestByMode(test, "concurrent");
    expect(selected).toBe(concurrent);
  });
});
