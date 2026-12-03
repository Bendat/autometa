import { defineConfig } from "vitest/config";

// Runs the integration tests in ./integration. Each one starts the real
// Vitest or Jest runner on the fixture features as a child process, so this
// config does not load the Autometa plugin itself.
export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 300_000,
  },
});
