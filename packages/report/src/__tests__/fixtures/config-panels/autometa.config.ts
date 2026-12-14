import { defineConfig } from "@autometa/config";

// A project whose config names report panels, relative to this folder, with a profile that names others.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    reporting: { report: { accent: "blue", panels: ["report/owners.panel.mjs"] } },
  },
  environments: {
    nightly: { reporting: { report: { panels: ["report/nightly.panel.mjs", "../shared/extra.panel.mjs"] } } },
  },
});
