import { describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import { ScenarioPendingError } from "../pending";
import type { ExecutorRuntime } from "../types";

const step = (id: string, text: string, line: number): SimpleStep => ({ id, keyword: "Given", text, location: { line, column: 1 } });

const feature = (steps: SimpleStep[]): SimpleFeature => ({
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Gated",
  uri: "features/gated.feature",
  description: "",
  tags: [],
  elements: [
    { id: "scenario-1", keyword: "Scenario", name: "gated scenario", description: "", tags: [], steps, location: { line: 2, column: 1 } },
  ],
  comments: [],
  location: { line: 1, column: 1 },
});

/** Registers one scenario whose step does `body`, runs its test, and returns what the host was told. */
const run = async (body: () => void, withSkip: boolean) => {
  const scopes = createScopes<object>();
  scopes.feature("Gated", () => {
    scopes.scenario("gated scenario", () => {
      scopes.given("a gate", body);
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({ feature: feature([step("s1", "a gate", 3)]), adapter });
  const tests: Array<() => Promise<void>> = [];
  const skipCurrentTest = vi.fn();
  const runtime = {
    suite: Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() }),
    test: Object.assign((_title: string, handler: () => Promise<void>) => void tests.push(handler), { skip: vi.fn(), only: vi.fn() }),
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
    ...(withSkip ? { skipCurrentTest } : {}),
  } as unknown as ExecutorRuntime;
  registerFeaturePlan({ plan, adapter, runtime, config: { test: {} } as ExecutorConfig });
  for (const test of tests) {
    await test();
  }
  return skipCurrentTest;
};

describe("a scenario that ends pending", () => {
  it("asks the host to report the running test as skipped, with the reason", async () => {
    const skip = await run(() => {
      throw new ScenarioPendingError("SHOP_OPEN is not set");
    }, true);
    expect(skip).toHaveBeenCalledTimes(1);
    expect(skip).toHaveBeenCalledWith("SHOP_OPEN is not set");
  });

  it("is left as a normal return on a host that cannot skip a running test", async () => {
    await expect(
      run(() => {
        throw new ScenarioPendingError("SHOP_OPEN is not set");
      }, false)
    ).resolves.toBeDefined();
  });

  it("does not ask for a skip when the scenario passed", async () => {
    const skip = await run(() => undefined, true);
    expect(skip).not.toHaveBeenCalled();
  });
});
