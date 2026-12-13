import { defineConfig } from "vitest/config";

// `pnpm coverage` runs the tests again for coverage, so it leaves out the files that measure nothing there:
// the runner's type claims, which the compiler checks and which run no code of the package. `pnpm test` still runs them.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    include: [
      "src/**/__test__/**/*.test.ts",
      "test/**/*.test.ts",
      "integration/**/*.test.ts",
    ],
    exclude: ["**/.reference/**", ...(coverageRun ? ["src/__test__/runner.types.test.ts"] : [])],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/__test__/**"],
      thresholds: {
        lines: 90,
        branches: 86,
        functions: 90,
        statements: 90,
      },
    },
  },
});
