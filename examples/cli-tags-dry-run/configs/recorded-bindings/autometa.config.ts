import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder, with one group. The same sentence is defined at the root
// and in the group, and a feature of the group runs the group's own. Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["groups"],
      steps: ["steps/root.steps.ts", "groups/**/autometa.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: { returns: { root: "groups/returns", modules: ["late-returns"] } },
    },
    test: { timeout: [30, "s"] },
  },
});
