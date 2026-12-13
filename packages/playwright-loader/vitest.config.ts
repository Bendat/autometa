import { configDefaults, defineConfig } from "vitest/config";

// `pnpm test` runs the differential, which drives real Playwright processes (minutes on a CI runner).
// `pnpm coverage` runs the same tests again, so it leaves that one out: it adds nothing to the
// loader's coverage that `pnpm test` has not already proven. The differential is several spec files,
// `differential*.spec.ts`, so that they run in parallel. The folder the differential writes its
// projects to holds spec files of its own, which are never tests.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    exclude: [
      ...configDefaults.exclude,
      ".conformance/**",
      ...(coverageRun ? ["src/__tests__/differential*.spec.ts"] : []),
    ],
  },
});
