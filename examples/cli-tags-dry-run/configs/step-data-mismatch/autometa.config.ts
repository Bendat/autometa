import { defineConfig } from "@autometa/autometa/config";

// A project of its own. refills.feature gives a step a table its definition does not declare (AM2302), and `verify` says so
// before anything runs; a run without `verify` fails the same scenario with the same code when the step starts.
// Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["steps/root.steps.ts"],
    },
    test: { timeout: [30, "s"] },
  },
});
