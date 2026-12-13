import { defineConfig } from "vitest/config";

// Runs the integration tests in ./integration. Each one starts the real Playwright runner on a fixture project as a child
// process, so this config does not load the Autometa plugin itself.
export default defineConfig({
  test: {
    environment: "node",
    include: ["integration/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
