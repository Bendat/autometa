import { Then } from "../suite";
import { ensure } from "@autometa/core";
import type { LifecycleStepRecord, StepLifecycleStatus } from "../world";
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

Then("the lifecycle should record the following step outcomes:", (world) => {
  const table = requireTable(world, "horizontal");
  const expected = table.records<{ step: string; status: StepLifecycleStatus }>();

  for (const { step, status } of expected) {
    const record = ensure(
      world.app.shared.lifecycle.stepHistory.find((entry) => entry.step === step),
      { label: `Expected lifecycle history to contain step "${step}".` }
    )
      .toBeDefined()
      .value as LifecycleStepRecord;
    ensure(record.status, {
      label: `Expected step "${step}" to have status "${status}" but received "${record.status}".`,
    }).toStrictEqual(status);
  }
});
