import { defineConfig } from "@autometa/autometa";

const hoistedScope = process.env.AUTOMETA_HOISTED_SCOPE === "directory" ? "directory" : "tag";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features/**/*.feature"],
      // The root, then each group and module node, then the step files. A node is imported before the steps that use it.
      steps: [
        "src/suite.ts",
        "src/groups/**/node.ts",
        "src/groups/**/*.steps.ts",
      ],
    },
    modules: {
      stepScoping: "scoped",
      hoistedFeatures: {
        scope: hoistedScope,
        strict: true,
      },
      groups: {
        api: {
          root: "src/groups/api",
          modules: ["example", "other"],
        },
      },
    },
  },
});

