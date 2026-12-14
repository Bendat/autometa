import { defineConfig } from "@autometa/autometa/config";

// A config with groups and modules, used to try `autometa list`. Every path is relative to THIS
// folder. Groups: api (two modules), back-office (one module), web (one module).
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["groups/**/*.feature"],
      steps: ["../src/steps", "../src/step-definitions.ts"],
    },
    modules: {
      stepScoping: "scoped",
      relativeRoots: {
        features: [".features/**/*.feature"],
        steps: ["steps/**/*.steps.ts"],
      },
      groups: {
        web: { root: "groups/web", modules: ["checkout"] },
        "back-office": { root: "groups/back-office", modules: ["users"] },
        api: { root: "groups/api", modules: ["countries", "cities"] },
      },
    },
  },
  environments: {
    // A profile that keeps only the @smoke scenarios, to show tags and -e in a listing.
    smoke: { test: { tagFilter: "@smoke" } },
  },
});
