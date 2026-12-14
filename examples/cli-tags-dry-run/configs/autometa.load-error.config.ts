import { defineConfig } from "@autometa/autometa/config";

// The step root holds a file that throws while it loads: `autometa run --standalone` exits 3.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../features"],
      steps: ["../src/broken-steps/throws.ts"],
    },
  },
});
