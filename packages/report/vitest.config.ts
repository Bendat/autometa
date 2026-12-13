import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./vitest.global-setup.ts"],
    include: ["src/**/*.spec.ts", "src/**/*.spec.tsx"],
    // The render test builds the app once; give it room.
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
