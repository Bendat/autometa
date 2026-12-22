import { configDefaults, defineConfig } from "vitest/config";

// `pnpm coverage` runs the tests again for coverage, so it leaves out the files that measure nothing there:
// the differential, which drives real Jest processes whose code is not measured. `pnpm test` still runs them.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/__test*__/**"],
    },
    exclude: [
      ...configDefaults.exclude,
      ...(coverageRun ? ["src/__tests__/differential*.spec.ts"] : []),
    ],
    globals: true,
    passWithNoTests: true,
  },
});
