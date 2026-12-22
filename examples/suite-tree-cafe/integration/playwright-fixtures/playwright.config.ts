/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { defineConfig } from "@playwright/test";

// `FIXTURES_NO_BROWSER` points Playwright at a browser that is not there: a scenario that asks for `page` then fails, and
// one that does not passes. That is how the test sees which scenarios launch a browser, with or without one installed.
export default defineConfig({
  testDir: "./specs",
  outputDir: process.env.FIXTURES_OUTPUT,
  workers: 1,
  retries: 0,
  reporter: [["./steps-reporter.ts"]],
  timeout: 30_000,
  use: {
    screenshot: "on",
    ...(process.env.FIXTURES_NO_BROWSER ? { launchOptions: { executablePath: "/no-browser-here" } } : {}),
  },
});
