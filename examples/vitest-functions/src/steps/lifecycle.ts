import { Then, tableOf } from "../suite";
import { ensure } from "@autometa/autometa";

Then(
  "the lifecycle should have recorded {int} feature setup runs",
  (expected, world) => {
    ensure(world.app.shared.lifecycle.beforeFeatureRuns, {
      label: `Expected ${expected} beforeFeature hook run(s) but found ${world.app.shared.lifecycle.beforeFeatureRuns}.`,
    }).toStrictEqual(expected);
  }
);

Then("the lifecycle scenario order should equal:", { table: tableOf({ scenario: "string" }) }, (world) => {
  const expected = world.table.hashes().map((row) => row.scenario);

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

// The shared feature (examples/.features/http/lifecycle-hooks.feature) lists each step with the status it ended in, as
// `AfterStep` recorded it from `step.status`.
Then(
  "the lifecycle should record the following step outcomes:",
  { table: tableOf({ step: "string", status: "string" }) },
  (world) => {
  for (const { step, status } of world.table.hashes()) {
    const entry = world.app.shared.lifecycle.stepHistory.find((recorded) => recorded.step === step);
    ensure(entry, { label: `Expected lifecycle history to contain step "${step}".` }).toBeDefined();
    ensure(entry?.status, { label: `Expected step "${step}" to have ended ${status}.` }).toStrictEqual(status);
  }
  }
);
