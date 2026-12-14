import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder, with two groups under `stepScoping: "scoped"`. The root is a suite tree.
// The billing group has a node (groups/billing/autometa.steps.ts). The shipping group has none, so its feature runs
// on the root's steps, and `verify` warns with AM2532. Every path is relative to THIS folder.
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
