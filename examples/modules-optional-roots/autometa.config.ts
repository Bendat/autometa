import { defineConfig } from "@autometa/autometa";

// No `roots`. The tree is found through the modules: each module's features are its `.features` folder, and its steps
// are the group's node file (which imports the root and declares both modules) plus its own `steps` folder.
export default defineConfig({
  default: {
    runner: "vitest",
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: [
          // The group's node: the root, the group and both modules.
          "../node.ts",
          // Module-level step files.
          "steps/**/*.steps.ts",
        ],
      },
      groups: {
        backoffice: {
          root: "src/groups/backoffice",
          modules: ["reports", "orders"],
        },
      },
    },
  },
});
