import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    // Each test file runs the reporting project through a nested vitest
    // process; that takes a few seconds.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    coverage: {
      enabled: false,
    },
  },
});
