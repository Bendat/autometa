import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder: one scenario that fails on its first attempt and passes on its second, so a
// run shows what the HTTP ledger holds in each attempt. Every path is relative to THIS folder.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      steps: ["steps"],
    },
    // A retry needs a timeout: each attempt is held to it.
    test: { retries: 1, timeout: [30, "s"] },
  },
});
