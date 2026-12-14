import { defineConfig } from "@autometa/autometa/config";

// `experimental` matches no known key: AM1004 warning, and the run goes on. With --strict it is
// an error and the command exits 2.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["../features"],
      steps: ["../src/steps", "../src/step-definitions.ts"],
    },
    test: { tagFilter: "not @wip" },
    experimental: true,
  } as never,
});
