import { ensure } from "@autometa/autometa";

import { Then, tableOf } from "../../suite";

Then(
  "the lifecycle should have recorded {int} feature setup runs",
  (expected, world) => {
    const { lifecycle } = world.app.shared;
    ensure(lifecycle.beforeFeatureRuns, {
      label: `Expected ${expected} beforeFeature hook run(s) but found ${lifecycle.beforeFeatureRuns}.`,
    }).toStrictEqual(expected);
  }
);

Then(
  "the lifecycle scenario order should equal:",
  { table: tableOf({ scenario: "string" }) },
  (world) => {
    const expected = world.table.hashes().map((record) => record.scenario);
    const { scenarioOrder } = world.app.shared.lifecycle;

    ensure(scenarioOrder.length, {
      label: `Expected ${expected.length} scenario entries but found ${scenarioOrder.length}.`,
    }).toStrictEqual(expected.length);

    for (let index = 0; index < expected.length; index += 1) {
      const actual = scenarioOrder[index];
      const anticipated = expected[index];
      ensure(actual, {
        label: `Scenario at position ${index + 1} should be "${anticipated}" but was "${actual}".`,
      }).toStrictEqual(anticipated);
    }
  }
);

// The shared feature (examples/.features/http/lifecycle-hooks.feature) lists each step with the status it ended in, as
// `AfterStep` recorded it from `step.status`.
Then(
  "the lifecycle should record the following step outcomes:",
  { table: tableOf({ step: "string", status: "string" }) },
  (world) => {
    for (const { step, status } of world.table.hashes()) {
      const record = ensure(
        world.app.shared.lifecycle.stepHistory.find((entry) => entry.step === step),
        { label: `Expected lifecycle history to contain step "${step}".` }
      )
        .toBeDefined()
        .value;
      ensure(record.status, {
        label: `Expected step "${step}" to have status "${status}" but received "${record.status}".`,
      }).toStrictEqual(status);
    }
  }
);
