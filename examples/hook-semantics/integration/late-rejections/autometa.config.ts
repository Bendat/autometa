import { defineConfig } from "@autometa/autometa/config";

// The project of ../late-rejections.test.ts: two features, so that a run can have two workers.
export default defineConfig({
  default: {
    roots: {
      features: ["./features"],
      steps: ["./suite.ts"],
    },
  },
});
