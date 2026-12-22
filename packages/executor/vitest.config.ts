import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const workspaceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export default defineConfig({
  resolve: {
    alias: {
      "@autometa/gherkin": resolve(workspaceRoot, "packages/gherkin/src"),
      "@autometa/scopes": resolve(workspaceRoot, "packages/scopes/src"),
      "@autometa/config": resolve(workspaceRoot, "packages/config/src"),
      "@autometa/errors": resolve(workspaceRoot, "packages/errors/src"),
    },
  },
  test: {
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/__test*__/**"],
      provider: "v8",
      reporter: ["text", "lcov"],
      thresholds: {
        lines: 67,
        branches: 52,
        functions: 76,
        statements: 67,
      },
    },
  },
});
