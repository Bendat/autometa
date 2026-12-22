import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.spec.ts"],
    // The bin specs start the CLI as a child process, which can pass 5 s under coverage on CI.
    testTimeout: 30_000,
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**"],
      provider: "v8",
      reporter: ["text", "lcov"],
    },
  },
});
