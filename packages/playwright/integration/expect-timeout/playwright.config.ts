import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Run by `../expect-timeout.test.ts`: a real Playwright run, the only place the config's `expect.timeout` is read.
export default defineConfig({
  testDir: ".",
  testMatch: "*.pw.ts",
  outputDir: join(tmpdir(), "autometa-playwright-expect-timeout"),
  reporter: "line",
  expect: { timeout: 300 },
});
