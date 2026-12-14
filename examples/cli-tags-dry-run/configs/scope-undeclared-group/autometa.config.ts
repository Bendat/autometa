import { defineConfig } from "@autometa/autometa/config";

// A project of its own. No group is declared, and refunds.feature names one (@scope(returns)) that the config does not
// declare, so it cannot be placed: AM2108 fails that feature, and the other one runs. Every path is relative to THIS folder.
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
