import { Given, Then } from "#groups/loyalty";

Given("the loyalty key is set", ({ env, ensure }) => {
  // Required in this group, so its type is `string`: no undefined to check.
  ensure(env.CAFE_LOYALTY_KEY.length > 0).toBe(true);
});

Then("the loyalty key is read by name and never listed", ({ env, ensure }) => {
  // A secret is not enumerable: it is left out of a spread, `Object.keys` and JSON, but a read by name still works.
  ensure(Object.keys(env).includes("CAFE_LOYALTY_KEY")).toBe(false);
  ensure(JSON.stringify(env).includes(env.CAFE_LOYALTY_KEY)).toBe(false);
});
