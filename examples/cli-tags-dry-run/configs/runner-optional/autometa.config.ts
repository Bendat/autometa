import { defineConfig } from "@autometa/autometa/config";

// No `runner`: `autometa run` uses the built-in runtime, although vitest.config.ts is in this folder.
export default defineConfig({
  default: {
    roots: { features: ["features"], steps: ["steps"] },
  },
});
