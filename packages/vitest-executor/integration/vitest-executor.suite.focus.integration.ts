/**
 * A focused suite whose scenarios are all excluded, and `.only`.
 *
 * Vitest focuses on the suite itself: a `Rule.only` whose scenarios are all tag-excluded still
 * makes it skip every other scenario of the file, and since no test runs, no `beforeAll` runs
 * either. The feature and its excluded scenarios must therefore be reported while the file is
 * collected. This file is separate because `.only` focuses the whole test file.
 */
import { expect, it } from "vitest";
import { defineConfig } from "@autometa/config";
import { registerTestListener, resetEventBus } from "@autometa/events";
import { parseGherkin } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";
import { execute } from "../src";

interface World {
  readonly value?: number;
}

const seen: string[] = [];
resetEventBus();
registerTestListener({
  onEvent({ event }) {
    if (event.type === "feature.started" || event.type === "feature.completed") {
      seen.push(event.type);
    }
    if (event.type === "scenario.completed") {
      const named = event as unknown as { pickle: { name: string } };
      const metadata = (event as { metadata?: { status?: string; reason?: string } }).metadata;
      seen.push(
        `${named.pickle.name}: ${metadata?.status}${metadata?.reason ? ` (${metadata.reason})` : ""}`
      );
    }
  },
});

const scopes = createScopes<World>();
const ran: string[] = [];
scopes.feature("Focused suite", () => {
  scopes.scenario("A is outside the focused rule", () => {
    scopes.given("a step", () => void ran.push("A"));
  });
  scopes.rule.only("Focused rule", () => {
    scopes.scenario("D is excluded", () => {
      scopes.given("a step", () => void ran.push("D"));
    });
    scopes.scenario("E is excluded", () => {
      scopes.given("a step", () => void ran.push("E"));
    });
  });
});
const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
const plan = buildTestPlan({
  adapter,
  feature: parseGherkin(
    [
      "Feature: Focused suite",
      "  Scenario: A is outside the focused rule",
      "    Given a step",
      "",
      "  Rule: Focused rule",
      "    @wip",
      "    Scenario: D is excluded",
      "      Given a step",
      "",
      "    @wip",
      "    Scenario: E is excluded",
      "      Given a step",
      "",
    ].join("\n")
  ),
});

execute({
  plan,
  adapter,
  config: defineConfig({
    default: {
      runner: "vitest",
      roots: { features: ["features"], steps: ["steps"] },
      test: { tagFilter: "not @wip" },
    },
  }).current(),
});

// Focused on purpose: Vitest has already focused the file because of the rule, and this check
// does not change which of the feature's scenarios run. It runs after the file is collected.
it.only("reports the feature that focus skips entirely", () => {
  // Vitest skips A (outside the focused suite) and the rule runs no test.
  expect(ran).toEqual([]);
  expect(seen).toEqual([
    "feature.started",
    "D is excluded: skipped (tag-filter)",
    "E is excluded: skipped (tag-filter)",
    "feature.completed",
  ]);
});
