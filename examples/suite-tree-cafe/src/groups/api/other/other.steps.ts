import { journal } from "../../../journal";
import { Given, Then } from "#groups/api/other";

Given("the api module step is visible", () => {
  journal.record("api:other:seen");
});

Then("only the other module's step ran", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry.endsWith(":seen") && entry.startsWith("api:"))).toEqual([
    "api:seen",
    "api:other:seen",
  ]);
});
