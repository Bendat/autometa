import { defineConfig } from "@autometa/autometa/config";

// Shared by both integrations: the Vitest plugin (vitest.integration.config.ts)
// and the Jest transformer (jest.integration.config.cjs) read the same roots, so
// the same feature files run under both.
//
// The suite is a tree with one root: src/suite.ts declares it, and each step file
// imports `Given`, `When`, `Then` and the rest from it.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["./features"],
      steps: ["./src/suite.ts", "./src/steps/*.steps.ts"],
    },
  },
});
