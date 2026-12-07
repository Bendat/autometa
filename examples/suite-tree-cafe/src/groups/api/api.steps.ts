import { journal } from "../../journal";
import { Before, Given, Then } from "#groups/api";

// Same hook kind as the root's, and one level down: it runs after the root's.
Before(() => {
  journal.record("api:before");
});

// A default for the group's state slot: every scenario below the group starts with a customer, and a step may change it.
Before(({ state }) => {
  state.customer = "a walk-in customer";
});

Given("the api group steps are loaded", () => {
  journal.record("api:seen");
});

Given("the api group serves a {drink}", (name: string, { ensure, is }) => {
  ensure(name).toBeOnTheMenu();
  ensure({ served: name, extras: 0 }).toEqual({ served: is.toBeOnTheMenu(), extras: 0 });
  journal.record(`api:served:${name}`);
});

Then("the api setup ran after the root setup", ({ ensure }) => {
  ensure(journal.entries().slice(0, 2)).toEqual(["root:before", "api:before"]);
});
