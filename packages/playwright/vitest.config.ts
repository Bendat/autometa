import { configDefaults, defineConfig } from "vitest/config";

// `pnpm coverage` runs the tests again for coverage, so it leaves out the type claims, which the compiler checks and
// which run no code of the package. `pnpm test` still runs them. The browser test is `test:integration`.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      "integration/**",
      ...(coverageRun ? ["src/__tests__/type-tests.spec.ts"] : []),
    ],
    coverage: {
      include: ["src/**/*.ts"],
      exclude: ["src/**/__tests__/**"],
    },
  },
});
