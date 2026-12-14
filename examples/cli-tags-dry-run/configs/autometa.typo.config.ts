import { defineConfig } from "@autometa/autometa/config";

// `loging` is a misspelling of `logging`: AM1004 error with a "did you mean" hint, exit 2.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../features"],
      steps: ["../src/steps", "../src/step-definitions.ts"],
    },
    loging: { http: false },
  } as never,
});
