// A feature's suite metadata: what a runtime is told when the executor registers a feature's suite.
import { describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import type { SimpleFeature } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import type { ExecutorRuntime } from "../types";

const feature: SimpleFeature = {
  id: "feature-1",
  keyword: "Feature",
  language: "en",
  name: "Ordering",
  uri: "features/ordering.feature",
  description: "",
  tags: ["@perf"],
  elements: [
    {
      id: "scenario-1",
      keyword: "Scenario",
      name: "Order a drink",
      description: "",
      tags: ["@perf:weight=3"],
      steps: [{ id: "s1", keyword: "When", text: "I order a drink", location: { line: 4, column: 3 } }],
      location: { line: 3, column: 3 },
    },
  ],
  comments: [],
  location: { line: 1, column: 1 },
};

describe("a feature's suite, as the executor registers it", () => {
  it("names the feature's file, so a runtime can tell features with the same name apart", () => {
    const scopes = createScopes<object>();
    scopes.feature("Ordering", () => {
      scopes.scenario("Order a drink", () => {
        scopes.when("I order a drink", () => undefined);
      });
    });
    const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
    const plan = buildTestPlan({ feature, adapter });
    const seen: Array<{ title: string; metadata: unknown }> = [];
    let current: unknown;
    const suite = Object.assign(
      (title: string, handler: () => void) => {
        seen.push({ title, metadata: current });
        handler();
      },
      {
        skip: vi.fn(),
        only: vi.fn(),
        __withMetadata: (metadata: unknown, register: () => void) => {
          const previous = current;
          current = metadata;
          try {
            register();
          } finally {
            current = previous;
          }
        },
      }
    );
    const runtime = {
      suite,
      test: Object.assign(vi.fn(), { skip: vi.fn(), only: vi.fn() }),
      beforeAll: vi.fn(),
      afterAll: vi.fn(),
      beforeEach: vi.fn(),
      afterEach: vi.fn(),
      currentTestName: vi.fn(),
    } as unknown as ExecutorRuntime;

    registerFeaturePlan({ plan, adapter, runtime, config: { test: {} } as ExecutorConfig });

    expect(seen[0]).toEqual({
      title: "Ordering",
      metadata: { kind: "feature", keyword: "Feature", uri: "features/ordering.feature" },
    });
  });
});
