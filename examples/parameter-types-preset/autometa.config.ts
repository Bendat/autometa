import { defineConfig } from "@autometa/core/config";

// Shared by both integrations: the Vitest plugin (vitest.integration.config.ts)
// and the Jest transformer (jest.integration.config.cjs) read the same roots, so
// the same feature files run under both.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["./features"],
      steps: ["./src/step-definitions.ts"],
    },
  },
});
