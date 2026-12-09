import { defineConfig } from "@playwright/test";

// A made-up token for the "relay token is kept out of the report" scenario. Set here, not in the scripts, so it works on every OS.
process.env.CAFE_RELAY_TOKEN ??= "relay-token-not-real-0001";

// `pnpm run features:playwright`: src/features.spec.ts imports the feature files and the loader runs them as tests.
export default defineConfig({
  testDir: "./src",
  testMatch: "features.spec.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 30_000,
});
