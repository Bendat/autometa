import { defineConfig } from "vitest/config";

// Runs the playbook in integration/. Each test spawns the real `autometa` binary against this
// example project, so files run one at a time and tests within a file run in order.
export default defineConfig({
  test: {
    environment: "node",
    include: ["integration/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
