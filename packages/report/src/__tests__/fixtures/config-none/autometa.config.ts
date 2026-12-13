import { defineConfig } from "@autometa/config";

// A project whose config says nothing about the report.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
  },
});
