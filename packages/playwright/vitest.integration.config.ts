import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    coverage: {
      enabled: false,
    },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
