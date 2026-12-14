import { defineConfig } from "@autometa/autometa/config";

// A project written as a suite tree: `src/suite.ts` is the root (every feature in `features/` is on it), and the
// `*.steps.ts` files add their steps and hooks to it.
export default defineConfig({
  default: {
    runner: process.env.HOOK_SEMANTICS_RUNNER === "jest" ? "jest" : "vitest",
    roots: {
      features: ["./features"],
      steps: ["./src/suite.ts", "./src/*.steps.ts"],
    },
    events: ["./src/hook-errors.events.ts"],
    test: {
      // The scenario timeout. It bounds every scenario, and it is the only
      // limit on a hook or step that does not declare a timeout of its own.
      timeout: [1500, "ms"],
    },
  },
});
