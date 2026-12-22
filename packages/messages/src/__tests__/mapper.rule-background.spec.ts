import type { Envelope } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { mapRun } from "./fixtures.js";
import { Clock, Script, picklesOf } from "./script.js";

const URI = "features/till.feature";
const SOURCE = `Feature: Till
  Background:
    Given a shop

  Rule: card payments
    Background:
      And a card reader

    Scenario: paying
      And a basket
      When the customer taps

    Scenario Outline: paying <amount>
      When the customer taps <amount>

      Examples:
        | amount |
        | 5      |
`;

/** What a viewer reads for each step of a test case: its keyword and line in the document, and whose Background it is. */
function stepsOf(envelopes: readonly Envelope[], pickleId: string) {
  const feature = envelopes.find((e) => e.gherkinDocument)?.gherkinDocument?.feature;
  const rule = feature?.children.find((child) => child.rule)?.rule;
  const scenarios = (rule?.children ?? []).flatMap((child) => (child.scenario ? [child.scenario] : []));
  const sources = [
    { from: "feature background", steps: feature?.children.find((child) => child.background)?.background?.steps },
    { from: "rule background", steps: rule?.children.find((child) => child.background)?.background?.steps },
    ...scenarios.map((scenario) => ({ from: "scenario", steps: scenario.steps })),
  ];
  const astSteps = new Map(
    sources.flatMap(({ from, steps }) => (steps ?? []).map((step) => [step.id, { from, step }] as const))
  );
  const pickle = envelopes.find((e) => e.pickle?.id === pickleId)?.pickle;
  const testCase = envelopes.find((e) => e.testCase?.pickleId === pickleId)?.testCase;
  return (testCase?.testSteps ?? []).map((testStep) => {
    const pickleStep = pickle?.steps.find((step) => step.id === testStep.pickleStepId);
    const ast = astSteps.get(pickleStep?.astNodeIds[0] ?? "");
    return [ast?.step.keyword, pickleStep?.text, ast?.step.location.line, ast?.from];
  });
}

describe("a scenario in a Rule with a Background", () => {
  const clock = new Clock();
  const events = picklesOf(URI, SOURCE).flatMap((pickle) => {
    const script = new Script(pickle, clock).scenarioStarted();
    pickle.steps.forEach((_step, index) => script.step(index));
    return script.scenarioCompleted({ status: "passed" }).events;
  });
  const envelopes = mapRun({ sources: { [URI]: SOURCE }, events });
  const pickles = envelopes.flatMap((e) => (e.pickle ? [e.pickle] : []));
  const testCases = envelopes.flatMap((e) => (e.testCase ? [e.testCase] : []));

  it("is matched with Cucumber's pickle, not given a synthesized one", () => {
    expect(pickles.map((pickle) => pickle.name)).toEqual(["paying", "paying 5"]);
    expect(pickles.filter((pickle) => pickle.astNodeIds.length === 0)).toEqual([]);
    expect(testCases.map((testCase) => testCase.pickleId)).toEqual(pickles.map((pickle) => pickle.id));
  });

  it("has a keyword and a line for every step, with both Backgrounds marked", () => {
    expect(testCases.map((testCase) => stepsOf(envelopes, testCase.pickleId))).toEqual([
      [
        ["Given ", "a shop", 3, "feature background"],
        ["And ", "a card reader", 7, "rule background"],
        ["And ", "a basket", 10, "scenario"],
        ["When ", "the customer taps", 11, "scenario"],
      ],
      [
        ["Given ", "a shop", 3, "feature background"],
        ["And ", "a card reader", 7, "rule background"],
        ["When ", "the customer taps 5", 14, "scenario"],
      ],
    ]);
    expect(envelopes.filter((e) => e.testStepFinished)).toHaveLength(7);
  });
});
