import { defineConfig } from "@autometa/config";

// The config sits above the Vite root (./tests). Every relative path below resolves against this
// folder, the project root, never against the Vite root.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["tests/features"], steps: ["steps"] },
    events: ["events"],
    modules: {
      stepScoping: "scoped",
      groups: {
        api: { root: "groups/api", modules: ["orders"] },
      },
    },
  },
});
