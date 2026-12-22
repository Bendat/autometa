import { defineConfig } from "@playwright/test";

// A made-up token for the "relay token is kept out of the report" scenario. Set here, not in the scripts, so it works on every OS.
process.env.CAFE_RELAY_TOKEN ??= "relay-token-not-real-0001";
// The `web` group reads Playwright's fixtures, and runs only where this is set.
process.env.CAFE_PLAYWRIGHT ??= "yes";

// `pnpm run features:playwright`: src/features.spec.ts imports the feature files and the loader runs them as tests. Autometa's
// reporter prints the run as `autometa run --standalone` does (one line for a scenario that passed, a failed one with its error
// under the step); Playwright's own `html` report and trace viewer show the same scenarios as steps, and run beside it.
export default defineConfig({
  testDir: "./src",
  testMatch: "features.spec.ts",
  workers: 1,
  retries: 0,
  reporter: [["@autometa/playwright-loader/reporter"]],
  timeout: 30_000,
});
