import { journal } from "../../../journal";
import { Given, Then } from "#groups/api/example";

// The api/other module has a step with this very text. Each module sees only its own, so a feature in this module
// never reaches the other one.
Given("the api module step is visible", () => {
  journal.record("api:example:seen");
});

Then("only the example module's step ran", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry.endsWith(":seen") && entry.startsWith("api:"))).toEqual([
    "api:seen",
    "api:example:seen",
  ]);
});
