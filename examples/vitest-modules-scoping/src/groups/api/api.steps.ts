import { Before, Given, Then } from "./node";

// Same hook kind as the root's, and one level down: it runs after the root's.
Before(({ app }) => {
  app.lifecycle.push("api:before");
});

Given("the api group steps are loaded", ({ state }) => {
  state.apiSeen = true;
});

Then("the api setup ran after the root setup", ({ app, ensure }) => {
  ensure(app.lifecycle).toStrictEqual(["root:before", "api:before"]);
});
