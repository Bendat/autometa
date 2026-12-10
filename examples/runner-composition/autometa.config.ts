import { defineConfig } from "@autometa/core";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      // Reuse the shared reference features, but run only the scenarios this
      // package implements.
      features: [
        "../.features/http/http-client.feature",
        "../.features/http/lifecycle-hooks.feature",
      ],
      // The root (`suite.ts`) first, then the step files that add to it.
      steps: ["./src/suite.ts", "./src/steps/**/*.steps.ts"],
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
