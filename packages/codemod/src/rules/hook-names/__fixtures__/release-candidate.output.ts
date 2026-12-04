import { Given, Before, After } from "@autometa/runner";

Before(async ({ app }) => {
  await app.db.reset();
});

After(async ({ app }) => {
  await app.db.close();
});

Given("a user", () => {});
