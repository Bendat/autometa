import { Given } from "../suite";

Given("the Brew Buddy API base URL is configured", async ({ app, env, state, ensure }) => {
  // Store base URL for any downstream steps that need it.
  state.apiBaseUrl = env.BREW_BUDDY_BASE_URL;

  // Verify API is healthy.
  await app.api.perform("get", "/health");
  const status = app.api.lastResponse?.status;
  ensure(status, { label: "health response status" }).toStrictEqual(200);
});
