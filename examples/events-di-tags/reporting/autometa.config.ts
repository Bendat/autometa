import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["./features"],
      steps: ["./steps/suite.ts", "./steps/checkout.steps.ts"],
    },
    // Left out and `@skip` scenarios are reported as skipped (see features/skipped.feature).
    test: { tagFilter: "not @wip" },
    // Loaded for side effects: the module registers the reporter.
    events: ["./support/step-reporter.events.ts", "./support/results.events.ts"],
  },
  environments: {
    // AUTOMETA_ENV=grouped: indent each step's console output under the step.
    grouped: {
      logging: { groupSteps: true },
    },
  },
  environment: (env) => env.byEnvironmentVariable("AUTOMETA_ENV"),
});
