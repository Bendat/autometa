import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { registerTestListener, resetEventBus } from "@autometa/events";
import { registerFeaturePlan } from "@autometa/executor";
import { parseGherkin } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import { createCliRuntime } from "./cli-runtime";

interface World {
  readonly value?: number;
}

/** Declares a scope for each scenario of a flat feature or of its Rules, with one generic step. */
async function run(
  source: string,
  modes: Record<string, "only" | "skip">,
  tagFilter: string
): Promise<string[]> {
  resetEventBus();
  const seen: string[] = [];
  const unsubscribe = registerTestListener({
    onEvent({ event }) {
      const named = event as { pickle?: { name: string }; feature?: { name: string } };
      if (event.type === "feature.started" || event.type === "feature.completed") {
        seen.push(event.type);
      }
      if (event.type === "scenario.completed") {
        const metadata = (event as { metadata?: { status?: string; reason?: string } }).metadata;
        seen.push(
          `${named.pickle?.name}: ${metadata?.status}${metadata?.reason ? ` (${metadata.reason})` : ""}`
        );
      }
    },
  });

  const feature = parseGherkin(source);
  const scopes = createScopes<World>();
  const declare = (element: { name: string; keyword: string }) => {
    const mode = modes[element.name];
    const builder = element.keyword.startsWith("Rule") ? scopes.rule : scopes.scenario;
    return mode ? builder[mode] : builder;
  };
  scopes.feature(feature.name, () => {
    for (const element of feature.elements) {
      if (element.keyword.startsWith("Rule")) {
        declare(element)(element.name, () => {
          for (const child of (element as unknown as { elements: Array<{ name: string; keyword: string }> }).elements) {
            declare(child)(child.name, () => {
              scopes.given(/^a step$/, () => undefined);
            });
          }
        });
      } else {
        declare(element)(element.name, () => {
          scopes.given(/^a step$/, () => undefined);
        });
      }
    }
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({ feature, adapter });

  const { runtime, execute } = createCliRuntime({ reporters: [] });
  registerFeaturePlan({
    plan,
    adapter,
    runtime,
    config: { test: { tagFilter } } as ExecutorConfig,
  });
  await execute();
  unsubscribe();
  return seen;
}

describe("skipped scenario events in the standalone runtime when something is focused", () => {
  beforeEach(() => resetEventBus());
  afterEach(() => resetEventBus());

  it("reports a tag-excluded scenario through the focused scenario, not the one focus skips", async () => {
    const seen = await run(
      `
Feature: Focus
  Scenario: A runs normally
    Given a step

  @wip
  Scenario: B is excluded
    Given a step

  Scenario: C is focused
    Given a step
`,
      { "C is focused": "only" },
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started",
      "B is excluded: skipped (tag-filter)",
      "C is focused: passed",
      "feature.completed",
    ]);
  });

  it("does the same when a suite is focused", async () => {
    const seen = await run(
      `
Feature: Focus
  Scenario: A is outside the rule
    Given a step

  @wip
  Scenario: B is excluded outside the rule
    Given a step

  Rule: Focused
    Scenario: C is in the focused rule
      Given a step

    @wip
    Scenario: D is excluded in the focused rule
      Given a step
`,
      { Focused: "only" },
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started",
      "B is excluded outside the rule: skipped (tag-filter)",
      "C is in the focused rule: passed",
      "D is excluded in the focused rule: skipped (tag-filter)",
      "feature.completed",
    ]);
  });
});
