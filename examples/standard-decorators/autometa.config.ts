import { defineConfig } from "@autometa/autometa/config";

// One suite file and one feature. The Vitest plugin, the Jest transformer, the Playwright loader and
// `autometa run --standalone` all read these roots.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts"],
    },
  },
});
