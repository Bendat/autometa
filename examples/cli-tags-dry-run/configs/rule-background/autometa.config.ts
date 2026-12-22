import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder: one feature with a Background of its own and a Rule with another.
// Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    test: { timeout: [30, "s"] },
  },
});
