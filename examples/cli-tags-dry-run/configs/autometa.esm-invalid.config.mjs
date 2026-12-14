import { defineConfig } from "@autometa/autometa/config";

// An ES module config whose settings are wrong in a way `defineConfig` itself reports (an empty
// environment name). The error is built by the ES copy of `@autometa/errors`, while the CLI runs from
// its CommonJS build: it must still be reported as a validation error (exit code 1), not as AM1002.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["../features"], steps: ["../src/steps"] },
  },
  environments: { " ": {} },
});
