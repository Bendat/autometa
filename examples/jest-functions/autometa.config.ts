import { defineConfig } from "@autometa/autometa/config";

// A project written as a suite tree: `src/suite.ts` is the root, and the step files add their steps to it.
export default defineConfig({
  default: {
    runner: "jest",
    roots: {
      features: ["./features"],
      steps: ["./src/suite.ts", "./src/steps"],
    },
  },
});
