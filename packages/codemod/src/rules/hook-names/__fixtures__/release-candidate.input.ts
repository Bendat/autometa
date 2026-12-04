import { Given, BeforeScenario, AfterScenario } from "@autometa/runner";

BeforeScenario(async ({ app }) => {
  await app.db.reset();
});

AfterScenario(async ({ app }) => {
  await app.db.close();
});

Given("a user", () => {});
