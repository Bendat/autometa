import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder: the steps send real HTTP calls to a small cafe service
// that each scenario starts on a free local port, through a client that has the cafe spec attached.
// Folders under `roots` and the spec's `source` are relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["steps"],
    },
    test: { timeout: [30, "s"] },
    openapi: {
      specs: {
        cafe: { source: "specs/cafe.yaml" },
      },
    },
  },
});
