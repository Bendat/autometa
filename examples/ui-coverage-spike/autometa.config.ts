import { defineConfig } from "@autometa/autometa/config";

// THROWAWAY spike. Standalone runtime, Playwright used as a library, so the run writes a real Messages stream (the
// Playwright host writes none yet: Q-142). Each folder of features/ is a group.
export default defineConfig({
  default: {
    runner: "standalone",
    roots: {
      features: ["features"],
      steps: ["src/suite.ts", "src/steps/*.steps.ts"],
    },
    modules: { stepScoping: "scoped", discover: "features" },
    test: { timeout: "30s" },
    // Playwright is left to Node, not bundled into the steps (it requires optional files esbuild cannot resolve).
    builder: { external: ["playwright-core"] },
  },
});
