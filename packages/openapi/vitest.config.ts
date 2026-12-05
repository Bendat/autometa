import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The first load in a file imports the bundler lazily; under coverage on a busy CI machine that alone can pass five seconds.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      thresholds: {
        lines: 90,
        branches: 90,
        functions: 90,
        statements: 90,
      },
    },
  },
});
