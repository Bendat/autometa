import { defineConfig } from "@autometa/autometa/config";

// A project of its own, as ./playwright-fixtures is: participants on the real Playwright runner, with video on.
export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["."],
      steps: ["suite.ts"],
    },
  },
});
