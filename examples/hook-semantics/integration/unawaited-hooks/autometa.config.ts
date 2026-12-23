import { defineConfig } from "@autometa/autometa/config";

// The project of ../unawaited-hooks.test.ts: one scenario, and one hook that forgets an `await`.
export default defineConfig({
  default: {
    roots: {
      features: ["./features"],
      steps: ["./suite.ts"],
    },
  },
});
