import { defineConfig } from "@autometa/autometa/config";

// A project of its own, for `autometa verify`: the removed v0 types, checked against the real matcher. The fixture
// features sit outside the example's `features` root, so the example's own runs never pick them up.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../../integration/fixtures"],
      steps: [
        "../../src/suite.ts",
        "../../src/steps/*.steps.ts",
        "./steps/*.steps.ts",
      ],
    },
  },
});
