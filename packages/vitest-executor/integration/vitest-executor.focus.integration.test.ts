/**
 * Skipped scenarios and `.only`.
 *
 * Vitest runs only the focused scenario once one is focused, so the scenario that reports a
 * tag-excluded neighbour must be chosen among the scenarios that will actually run. This file
 * is separate because `.only` focuses the whole test file.
 */
import { afterAll, expect } from "vitest";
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
scopes.feature("Focus", () => {
  scopes.scenario("A runs normally", () => {
    scopes.given("a step", () => void ran.push("A"));
  });
  scopes.scenario("B is excluded", () => {
    scopes.given("a step", () => void ran.push("B"));
  });
  scopes.scenario.only("C is focused", () => {
    scopes.given("a step", () => void ran.push("C"));
  });
  scopes.rule.only("Focused rule", () => {
    scopes.scenario("D is in the focused rule", () => {
      scopes.given("a step", () => void ran.push("D"));
    });
    scopes.scenario("E is excluded in the focused rule", () => {
      scopes.given("a step", () => void ran.push("E"));
    });
  });
});
const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
const plan = buildTestPlan({
  adapter,
  feature: parseGherkin(
    [
      "Feature: Focus",
      "  Scenario: A runs normally",
      "    Given a step",
      "",
      "  @wip",
      "  Scenario: B is excluded",
      "    Given a step",
      "",
      "  Scenario: C is focused",
      "    Given a step",
      "",
      "  Rule: Focused rule",
      "    Scenario: D is in the focused rule",
      "      Given a step",
      "",
      "    @wip",
      "    Scenario: E is excluded in the focused rule",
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

afterAll(() => {
  // A is not focused, so Vitest skips it: it neither runs nor reports B.
  expect(ran).toEqual(["C", "D"]);
  expect(seen).toEqual([
    "feature.started",
    "B is excluded: skipped (tag-filter)",
    "C is focused: passed",
    "D is in the focused rule: passed",
    "E is excluded in the focused rule: skipped (tag-filter)",
    "feature.completed",
  ]);
});
