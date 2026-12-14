import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder: the steps send real HTTP calls to a small menu service
// that each scenario starts on a free local port. Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["steps"],
    },
    test: { timeout: [30, "s"] },
  },
});
