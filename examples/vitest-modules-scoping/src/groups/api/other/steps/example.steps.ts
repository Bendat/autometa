import { Given } from "../node";

// Intentionally uses the same step text as api/example to prove module scoping:
// it should never be visible to a feature scoped to api/example.
Given("the api example module step is visible", () => {
  throw new Error("The api/other module step should not be visible to api/example features.");
});
