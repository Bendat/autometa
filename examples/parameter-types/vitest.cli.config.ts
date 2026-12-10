import { defineConfig } from "vitest/config";

// Runs the verify checks in integration/. Each test spawns the built `autometa` bin against a project in this example, so
// files run one at a time.
export default defineConfig({
  test: {
    environment: "node",
    include: ["integration/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
