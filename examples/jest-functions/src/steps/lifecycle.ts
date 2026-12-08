import { Then } from "../suite";
import { ensure } from "@autometa/core";
import { requireTable } from "../support/tables";

Then(
  "the lifecycle should have recorded {int} feature setup runs",
  (expected, world) => {
    ensure(world.app.shared.lifecycle.beforeFeatureRuns, {
      label: `Expected ${expected} beforeFeature hook run(s) but found ${world.app.shared.lifecycle.beforeFeatureRuns}.`,
    }).toStrictEqual(expected);
  }
);

Then("the lifecycle scenario order should equal:", (world) => {
  const table = requireTable(world, "horizontal");
  const expected = table.records<{ scenario: string }>().map((record) => String(record.scenario));

  ensure(world.app.shared.lifecycle.scenarioOrder.length, {
    label: `Expected ${expected.length} scenario entries but found ${world.app.shared.lifecycle.scenarioOrder.length}.`,
  }).toStrictEqual(expected.length);

  for (let index = 0; index < expected.length; index += 1) {
    const actual = world.app.shared.lifecycle.scenarioOrder[index];
    const anticipated = expected[index];
    ensure(actual, {
      label: `Scenario at position ${index + 1} should be "${anticipated}" but was "${actual}".`,
    }).toStrictEqual(anticipated);
  }
});

// The tree does not yet say how a step ended (an `AfterStep` hook runs after a failing step too), so this checks that
// each step was seen, not how it ended.
Then("the lifecycle should record the following steps:", (world) => {
  const table = requireTable(world, "horizontal");
  const expected = table.records<{ step: string }>();

  for (const { step } of expected) {
    ensure(
      world.app.shared.lifecycle.stepHistory.find((entry) => entry.step === step),
      { label: `Expected lifecycle history to contain step "${step}".` }
    ).toBeDefined();
  }
});
