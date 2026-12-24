import { configDefaults, defineConfig } from "vitest/config";

// `pnpm test` runs the differential, which drives real Playwright processes (minutes on a CI runner).
// `pnpm coverage` runs the same tests again, so it leaves that one out: it adds nothing to the
// loader's coverage that `pnpm test` has not already proven. The folder the differential writes its
// projects to holds spec files of its own, which are never tests.
const coverageRun = process.argv.includes("--coverage");

export default defineConfig({
  test: {
    // The specs compare what a host prints with what `autometa run --standalone` prints, and the standalone run writes CI
    // log groups where the environment names a CI (`reporting.ciGroups: "auto"`), as this repository's own CI does.
    env: { GITHUB_ACTIONS: "", GITLAB_CI: "", TF_BUILD: "" },
    coverage: {
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/__test*__/**"],
    },
    exclude: [
      ...configDefaults.exclude,
      ".conformance/**",
      ...(coverageRun ? ["src/__tests__/differential.spec.ts"] : []),
    ],
  },
});
