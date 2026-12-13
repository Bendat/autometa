import { defineConfig } from "@playwright/test";

// One spec file per run: the integration test names it in IMPORT_ORDER_SPEC. Playwright attributes a feature's tests to the
// spec file that is loading when `test.describe` runs, so two spec files in one run would not show each file's own order.
export default defineConfig({
  testDir: "./specs",
  testMatch: process.env.IMPORT_ORDER_SPEC ?? "*.spec.mjs",
  outputDir: process.env.IMPORT_ORDER_OUTPUT,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["json"]],
  timeout: 30_000,
});
