/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { defineConfig } from "@playwright/test";

// Video is on: the participants fixture records each participant's context itself and attaches the video.
export default defineConfig({
  testDir: "./specs",
  ...(process.env.PARTICIPANTS_OUTPUT ? { outputDir: process.env.PARTICIPANTS_OUTPUT } : {}),
  workers: 1,
  retries: 0,
  reporter: [["../playwright-fixtures/steps-reporter.ts"]],
  timeout: 30_000,
  use: { video: "on" },
});
