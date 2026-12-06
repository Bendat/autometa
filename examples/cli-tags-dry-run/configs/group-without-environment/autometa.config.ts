import { defineConfig } from "@autometa/core/config";

// A project of its own, in its own folder, with two groups under `stepScoping: "scoped"`. The billing
// group exports a steps environment (groups/billing/autometa.steps.ts). The shipping group exports
// none, so its feature has nowhere to run and fails with AM2112 (D-63). A third feature names a group the config
// does not declare (@scope(returns)), so it cannot be placed and fails with AM2108. The others run.
// Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features", "groups"],
      steps: ["steps/root.steps.ts", "groups/**/autometa.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        billing: { root: "groups/billing", modules: ["invoices"] },
        shipping: { root: "groups/shipping", modules: ["tracking"] },
      },
    },
    test: { timeout: [30, "s"] },
  },
});
