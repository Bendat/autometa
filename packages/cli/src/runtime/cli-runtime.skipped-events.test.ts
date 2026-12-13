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
  return runFeatures([{ source, modes }], tagFilter);
}

/** Registers several features on one runtime, as `autometa run --standalone` does, then runs it. */
async function runFeatures(
  features: ReadonlyArray<{ source: string; modes: Record<string, "only" | "skip"> }>,
  tagFilter: string
): Promise<string[]> {
  resetEventBus();
  const seen: string[] = [];
  const unsubscribe = registerTestListener({
    onEvent({ event }) {
      const named = event as { pickle?: { name: string }; feature?: { name: string } };
      if (event.type === "feature.started" || event.type === "feature.completed") {
        seen.push(features.length > 1 ? `${event.type}:${named.feature?.name}` : event.type);
      }
      if (event.type === "scenario.completed") {
        const metadata = (event as { metadata?: { status?: string; reason?: string } }).metadata;
        seen.push(
          `${named.pickle?.name}: ${metadata?.status}${metadata?.reason ? ` (${metadata.reason})` : ""}`
        );
      }
    },
  });

  const { runtime, execute } = createCliRuntime({ write: () => undefined });
  for (const { source, modes } of features) {
    registerOne(source, modes);
  }
  function registerOne(source: string, modes: Record<string, "only" | "skip">) {
    const feature = parseGherkin(source);
    const scopes = createScopes<World>();
    const declare = (element: { name: string; keyword: string }) => {
      const mode = modes[element.name];
      const builder = element.keyword.startsWith("Rule") ? scopes.rule : scopes.scenario;
      return mode ? builder[mode] : builder;
    };
    const featureMode = modes[feature.name];
    const featureBuilder = featureMode ? scopes.feature[featureMode] : scopes.feature;
    featureBuilder(feature.name, () => {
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
    registerFeaturePlan({
      plan,
      adapter,
      runtime,
      config: { test: { tagFilter } } as ExecutorConfig,
    });
  }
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

describe("skipped scenario events when a focused suite has no scenario that runs (standalone runtime)", () => {
  const focusedRuleAllExcluded = `
Feature: Focused rule
  Scenario: A is outside the rule
    Given a step

  Rule: Focused
    @wip
    Scenario: D is excluded
      Given a step

    @wip
    Scenario: E is excluded
      Given a step
`;
  const plain = `
Feature: Plain
  Scenario: P runs normally
    Given a step

  @wip
  Scenario: Q is excluded
    Given a step
`;

  it("reports the feature as one where nothing runs, since the focused rule still skips the rest", async () => {
    const seen = await run(focusedRuleAllExcluded, { Focused: "only" }, "not @wip");

    expect(seen).toEqual([
      "feature.started",
      "D is excluded: skipped (tag-filter)",
      "E is excluded: skipped (tag-filter)",
      "feature.completed",
    ]);
  });

  it("also reports the feature it skips, in another feature", async () => {
    const seen = await runFeatures(
      [
        { source: plain, modes: {} },
        { source: focusedRuleAllExcluded, modes: { Focused: "only" } },
      ],
      "not @wip"
    );

    // Neither feature runs a scenario: the focused rule skips every other scenario of the run.
    expect(seen).toEqual([
      "feature.started:Plain",
      "Q is excluded: skipped (tag-filter)",
      "feature.completed:Plain",
      "feature.started:Focused rule",
      "D is excluded: skipped (tag-filter)",
      "E is excluded: skipped (tag-filter)",
      "feature.completed:Focused rule",
    ]);
  });
});

describe("order of the events of features where nothing runs (standalone runtime)", () => {
  const parked = (name: string) => `
Feature: ${name}
  @wip
  Scenario: ${name} one
    Given a step
`;

  it("follows the order the features were registered in, whatever each one is", async () => {
    const focusedRule = `
Feature: Focused rule
  Scenario: A is outside the rule
    Given a step

  Rule: Focused
    @wip
    Scenario: D is excluded
      Given a step
`;
    const plain = `
Feature: Plain
  Scenario: P runs normally
    Given a step

  @wip
  Scenario: Q is excluded
    Given a step
`;
    const seen = await runFeatures(
      [
        { source: parked("First"), modes: {} },
        { source: plain, modes: {} },
        { source: focusedRule, modes: { Focused: "only" } },
        { source: parked("Last"), modes: {} },
      ],
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started:First",
      "First one: skipped (tag-filter)",
      "feature.completed:First",
      "feature.started:Plain",
      "Q is excluded: skipped (tag-filter)",
      "feature.completed:Plain",
      "feature.started:Focused rule",
      "D is excluded: skipped (tag-filter)",
      "feature.completed:Focused rule",
      "feature.started:Last",
      "Last one: skipped (tag-filter)",
      "feature.completed:Last",
    ]);
  });
});

describe("skipped scenario events when another feature is focused (standalone runtime)", () => {
  const plain = `
Feature: Plain
  Scenario: P runs normally
    Given a step

  @wip
  Scenario: Q is excluded
    Given a step
`;
  const focusedScenario = `
Feature: Focused scenario
  Scenario: R is not focused
    Given a step

  Scenario: S is focused
    Given a step
`;

  it("reports a feature the focus skips entirely, as one where nothing runs", async () => {
    const seen = await runFeatures(
      [
        { source: plain, modes: {} },
        { source: focusedScenario, modes: { "S is focused": "only" } },
      ],
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started:Plain",
      "Q is excluded: skipped (tag-filter)",
      "feature.completed:Plain",
      "feature.started:Focused scenario",
      "S is focused: passed",
      "feature.completed:Focused scenario",
    ]);
  });

  it("also when the focused feature is registered first or is a focused feature", async () => {
    const seen = await runFeatures(
      [
        { source: focusedScenario, modes: { "Focused scenario": "only" } },
        { source: plain, modes: {} },
      ],
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started:Plain",
      "Q is excluded: skipped (tag-filter)",
      "feature.completed:Plain",
      "feature.started:Focused scenario",
      "R is not focused: passed",
      "S is focused: passed",
      "feature.completed:Focused scenario",
    ]);
  });

  it("leaves a feature alone when nothing is focused anywhere", async () => {
    const seen = await runFeatures(
      [
        { source: plain, modes: {} },
        { source: focusedScenario, modes: {} },
      ],
      "not @wip"
    );

    expect(seen).toEqual([
      "feature.started:Plain",
      "P runs normally: passed",
      "Q is excluded: skipped (tag-filter)",
      "feature.completed:Plain",
      "feature.started:Focused scenario",
      "R is not focused: passed",
      "S is focused: passed",
      "feature.completed:Focused scenario",
    ]);
  });
});
