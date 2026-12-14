// #region opening-step
import { Given } from "../suite";

Given("the café is open", ({ log }) => {
  log("the doors are unlocked");
});
// #endregion

// #region env-step
// `env` is typed from the schema: CAFE_NAME is a string.
Given("the café is called {string}", (name: string, { env, ensure }) => {
  ensure(env.CAFE_NAME).toBe(name);
});
// #endregion
