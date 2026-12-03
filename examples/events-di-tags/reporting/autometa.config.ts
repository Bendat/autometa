import { defineConfig } from "@autometa/core/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["./features"],
      steps: ["./steps"],
    },
    // Loaded for side effects: the module registers the reporter.
    events: ["./support/step-reporter.events.ts"],
  },
  environments: {
    // AUTOMETA_ENV=grouped: indent each step's console output under the step.
    grouped: {
      logging: { groupSteps: true },
    },
  },
  environment: (env) => env.byEnvironmentVariable("AUTOMETA_ENV"),
});
