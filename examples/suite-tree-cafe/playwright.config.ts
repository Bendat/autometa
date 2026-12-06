import { defineConfig } from "@playwright/test";

// `pnpm run features:playwright`: src/features.spec.ts imports the feature files and the loader runs them as tests.
export default defineConfig({
  testDir: "./src",
  testMatch: "features.spec.ts",
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 30_000,
});
