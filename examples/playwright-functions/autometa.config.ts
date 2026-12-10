import { defineConfig } from "@autometa/core/config";

// A project written as a suite tree: `src/suite.ts` is the root, and the step files add their steps to it.
// The features are the shared Brew Buddy catalogue (`examples/.features`); `src/features.spec.ts` imports the two
// that Playwright runs, and the loader turns each into tests.

export default defineConfig({
  default: {
    runner: "playwright",
    roots: {
      features: ["../.features"],
      steps: ["./src/suite.ts", "./src/steps/**/*.steps.*"],
    },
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
