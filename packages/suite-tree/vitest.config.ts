import { configDefaults, defineConfig } from "vitest/config";

// `pnpm coverage` runs the tests again for coverage, so it leaves out the files that measure nothing there:
// the type claims, which the compiler checks and which run no code of the package. `pnpm test` still runs them.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      ...(coverageRun ? ["src/__tests__/type-tests*.spec.ts"] : []),
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      // The type claims are compiled, not run: only src/ is measured.
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**"],
      thresholds: {
        lines: 90,
        branches: 90,
        functions: 90,
        statements: 90,
      },
    },
  },
});
