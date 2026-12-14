import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["./src/steps", "./src/step-definitions.ts"],
    },
    test: {
      // Work-in-progress scenarios are excluded by default. `--tags`, AUTOMETA_TAGS and
      // CUCUMBER_FILTER_TAGS all override this filter for a single run.
      tagFilter: "not @wip",
      timeout: [30, "s"],
    },
  },
  environments: {
    // Profiles selected with `autometa run -e <name>` (or AUTOMETA_ENVIRONMENT). Each changes
    // test.tagFilter so the selected profile is visible in which scenarios run.
    smoke: { test: { tagFilter: "@smoke" } },
    payments: { test: { tagFilter: "@payments" } },
  },
});
