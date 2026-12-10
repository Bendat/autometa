import { Then, When, tableOf } from "../suite";

When("I request the menu listing", async ({ app }) => {
  await app.api.perform("get", "/menu");
});

Then(
  "the lifecycle should have recorded {int} feature setup runs",
  (runs: number, { app, ensure }) => {
    ensure(app.lifecycle.beforeFeatureRuns, { label: "beforeFeatureRuns" }).toStrictEqual(runs);
  }
);

Then(
  "the lifecycle scenario order should equal:",
  { table: tableOf({ scenario: "string" }) },
  ({ table, app, ensure }) => {
    const expected = table
      .hashes()
      .map((record) => String(record.scenario ?? "").trim())
      .filter(Boolean);

    ensure(app.lifecycle.scenarioOrder, { label: "scenarioOrder" }).toStrictEqual(expected);
  }
);

Then(
  "the lifecycle should record the following step outcomes:",
  { table: tableOf({ step: "string", status: "string" }) },
  ({ table, app, ensure }) => {
    const expected = table.hashes().map((record) => {
      return {
        step: String(record.step ?? ""),
        status: String(record.status ?? ""),
      };
    });

    for (const expectation of expected) {
      const match = app.lifecycle.stepHistory.find(
        (entry) => entry.step.trim() === expectation.step.trim()
      );
      ensure(match, { label: `step outcome ${expectation.step}` }).toBeDefined();
      ensure(match!.status, { label: `status for ${expectation.step}` }).toStrictEqual(
        expectation.status
      );
    }
  }
);
