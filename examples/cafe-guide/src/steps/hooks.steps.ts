import { After, Before, BeforeAll } from "../suite";

// #region hook-before-all
// Once per worker, before its first scenario: is the café up?
BeforeAll({ name: "the café answers" }, async ({ app, env, ensure }) => {
  const health = await fetch(`${env.CAFE_URL ?? app.cafe.url}/health`);
  ensure(health.status).toBe(200);
});
// #endregion

// #region hook-before
// Before every scenario of the suite, the root's first.
Before(({ scenario, log }) => {
  log(`starting "${scenario.name}"`);
});
// #endregion

// #region hook-after
// After every scenario, whatever its outcome. `scenario.status` is its verdict.
After(({ scenario, log }) => {
  log(`${scenario.status}: "${scenario.name}"`);
});
// #endregion
