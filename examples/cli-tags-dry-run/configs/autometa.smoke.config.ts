import { defineConfig } from "@autometa/autometa/config";

// A second config kept in its own folder. Every path is relative to THIS folder (the project
// root is the config file's folder), so they climb back to the example's features and steps.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../features"],
      steps: ["../src/steps", "../src/step-definitions.ts"],
    },
    test: { tagFilter: "@smoke" },
  },
});
