// #region playwright-config
import { defineConfig } from "@playwright/test";

// `src/features.spec.ts` imports the feature files, and the loader runs them as tests. Autometa's reporter prints the run as
// `autometa run --standalone` does; Playwright's own reports and trace viewer show the same scenarios as steps.
export default defineConfig({
  testDir: "./src",
  testMatch: "features.spec.ts",
  workers: 1,
  retries: 0,
  reporter: [["@autometa/playwright-loader/reporter"]],
  timeout: 30_000,
});
// #endregion
