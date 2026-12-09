import { defineConfig } from "@autometa/core/config";

// A project written as a suite tree: `src/suite.ts` is the root, and the step files add their steps to it.
// The features are the shared Brew Buddy catalogue (`examples/.features`) and this package's own playbooks.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../.features", "./features"],
      steps: ["./src/suite.ts", "./src/steps"],
    },
    events: ["./src/support/autometa.events.ts"],
    test: {
      timeout: [30, "s"],
    },
    logging: {
      http: true,
    },
    reporting: {
      hierarchical: {
        bufferOutput: false,
      },
    },
  },
});
