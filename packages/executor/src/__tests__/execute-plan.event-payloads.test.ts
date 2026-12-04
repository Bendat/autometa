import { afterEach, describe, expect, it, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import {
  registerTestListener,
  resetEventBus,
  type ScenarioEventMetadata,
} from "@autometa/events";
import type { SimpleFeature, SimpleStep } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { registerFeaturePlan } from "../execute-plan";
import type { ExecutorRuntime } from "../types";

interface World {
  readonly value?: number;
}

function step(id: string, keyword: string, text: string, line: number): SimpleStep {
  return { id, keyword, text, location: { line, column: 1 } };
}

function createFeature(steps: SimpleStep[]): SimpleFeature {
  return {
    id: "feature-1",
    keyword: "Feature",
    language: "en",
    name: "Payload feature",
    uri: "features/payload.feature",
    description: "",
    tags: [],
    elements: [
      {
        id: "scenario-1",
        keyword: "Scenario",
        name: "payload scenario",
        description: "",
        tags: [],
        steps,
        location: { line: 2, column: 1 },
      },
    ],
    comments: [],
    location: { line: 1, column: 1 },
  };
}

/** Runtime that executes registered tests immediately and collects them. */
function createRuntime() {
  const tests: Array<() => Promise<void>> = [];
  const suite = Object.assign(
    (_title: string, handler: () => void) => handler(),
    { skip: vi.fn(), only: vi.fn() }
  );
  const test = Object.assign(
    (_title: string, handler: () => Promise<void>) => {
      tests.push(handler);
    },
    { skip: vi.fn(), only: vi.fn() }
  );
  const runtime = {
    suite,
    test,
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    currentTestName: vi.fn(),
  } as unknown as ExecutorRuntime;
  return { runtime, tests, beforeAll: runtime.beforeAll, afterAll: runtime.afterAll };
}

function setup(
  handlers: { fail?: boolean },
  config: ExecutorConfig = { test: {} } as ExecutorConfig
) {
  const scopes = createScopes<World>();
  const { feature, scenario, given, then } = scopes;
  feature("Payload feature", () => {
    scenario("payload scenario", () => {
      given("a number {int}", () => undefined);
      then("it is checked", () => {
        if (handlers.fail) {
          throw new Error("check failed");
        }
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), {
    worldFactory: async () => ({}),
  });
  const plan = buildTestPlan({
    feature: createFeature([
      step("s1", "Given", "a number 7", 3),
      step("s2", "Then", "it is checked", 4),
    ]),
    adapter,
  });
  const created = createRuntime();
  registerFeaturePlan({ plan, adapter, runtime: created.runtime, config });
  return { tests: created.tests, beforeAll: created.beforeAll, afterAll: created.afterAll };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scenario event payloads", () => {
  it("adds status and durationMs while keeping result", async () => {
    resetEventBus();
    const seen: Array<ScenarioEventMetadata | undefined> = [];
    const unsubscribe = registerTestListener({
      onScenarioCompleted: ({ event }) => {
        seen.push(event.metadata);
      },
    });
    const { tests } = setup({});
    for (const run of tests) {
      await run();
    }
    unsubscribe();

    expect(seen).toHaveLength(1);
    const metadata = seen[0];
    expect(metadata?.status).toBe("passed");
    expect(metadata?.durationMs).toBeGreaterThanOrEqual(0);
    expect(metadata?.result).toMatchObject({ status: "passed" });
    expect("error" in (metadata ?? {})).toBe(false);
  });

  it("includes the error when the scenario fails", async () => {
    resetEventBus();
    const seen: Array<ScenarioEventMetadata | undefined> = [];
    const unsubscribe = registerTestListener({
      onScenarioCompleted: ({ event }) => {
        seen.push(event.metadata);
      },
    });
    const { tests } = setup({ fail: true });
    for (const run of tests) {
      await expect(run()).rejects.toThrow("check failed");
    }
    unsubscribe();

    expect(seen[0]?.status).toBe("failed");
    expect(seen[0]?.error).toBeInstanceOf(Error);
  });
});

describe("feature event payloads", () => {
  it("carries the feature file uri on feature.started and feature.completed", async () => {
    resetEventBus();
    const uris: Array<[string, string | undefined]> = [];
    const unsubscribe = registerTestListener({
      onFeatureStarted: ({ event }) => {
        uris.push(["started", event.feature.uri]);
      },
      onFeatureCompleted: ({ event }) => {
        uris.push(["completed", event.feature.uri]);
      },
    });
    const { beforeAll, afterAll } = setup({});
    for (const [hook] of (beforeAll as ReturnType<typeof vi.fn>).mock.calls) {
      await hook();
    }
    for (const [hook] of (afterAll as ReturnType<typeof vi.fn>).mock.calls) {
      await hook();
    }
    unsubscribe();

    expect(uris).toEqual([
      ["started", "features/payload.feature"],
      ["completed", "features/payload.feature"],
    ]);
  });
});

describe("logging.groupSteps", () => {
  it("groups step output only when enabled", async () => {
    resetEventBus();
    const group = vi.spyOn(console, "group").mockImplementation(() => undefined);
    const groupEnd = vi
      .spyOn(console, "groupEnd")
      .mockImplementation(() => undefined);

    const off = setup({});
    for (const run of off.tests) {
      await run();
    }
    expect(group).not.toHaveBeenCalled();

    const on = setup({}, {
      test: {},
      logging: { groupSteps: true },
    } as ExecutorConfig);
    for (const run of on.tests) {
      await run();
    }
    expect(group.mock.calls.map((call) => call[0])).toEqual([
      "Given a number 7",
      "Then it is checked",
    ]);
    expect(groupEnd).toHaveBeenCalledTimes(2);
  });
});
