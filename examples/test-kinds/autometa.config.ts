// #region config
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  // What every kind shares: one features folder, and a group for each app, found from its folder.
  default: {
    roots: { features: ["src/features"], steps: [] },
    modules: { stepScoping: "scoped", discover: "src/features" },
  },
  // One environment for each kind of test, with its own runner and its own glue.
  environments: {
    domain: {
      runner: "standalone",
      roots: { steps: ["src/glue/domain/suite.ts", "src/glue/domain/**/node.ts", "src/glue/domain/**/*.steps.ts"] },
    },
    component: {
      runner: "vitest",
      roots: { steps: ["src/glue/component/suite.ts", "src/glue/component/**/node.ts", "src/glue/component/**/*.steps.ts"] },
    },
  },
  // The kind a run gets when it names none.
  environment: (selector) => selector.defaultTo("domain"),
});
// #endregion
