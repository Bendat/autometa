import { defineConfig } from "@autometa/autometa/config";

// The fixture is a project of its own. The loader reads the config nearest to the folder Playwright runs in, which is this
// one, not the cafe's. Two groups, each with its own node, so `stepScoping: "scoped"` gives each feature its own step file.
export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["groups"],
      steps: ["suite.ts", "groups/**/node.ts", "groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: { slow: { root: "groups/slow" }, fast: { root: "groups/fast" } },
    },
  },
});
