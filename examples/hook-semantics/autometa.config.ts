import { defineConfig } from "@autometa/core/config";

export default defineConfig({
  default: {
    runner: process.env.HOOK_SEMANTICS_RUNNER === "jest" ? "jest" : "vitest",
    roots: {
      features: ["./features"],
      steps: ["./src/steps.ts"],
    },
    events: ["./src/hook-errors.events.ts"],
    test: {
      // The scenario timeout. It bounds every scenario, and it is the only
      // limit on a hook or step that does not declare a timeout of its own.
      timeout: [1500, "ms"],
    },
  },
});
