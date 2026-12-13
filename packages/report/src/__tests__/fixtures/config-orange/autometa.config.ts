import { defineConfig } from "@autometa/config";

// A project whose config picks the report's accent, with a profile that picks another.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    reporting: { report: { accent: "orange" } },
  },
  environments: {
    nightly: { reporting: { report: { accent: "plum" } } },
    quiet: { test: { timeout: 1000 } },
  },
});
