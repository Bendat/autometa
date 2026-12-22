import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.spec.ts"],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**"],
      provider: "v8",
      reporter: ["text", "lcov"],
    },
  },
});
