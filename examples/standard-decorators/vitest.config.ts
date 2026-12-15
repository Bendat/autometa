import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// `pnpm run features:vitest`: the plugin turns each feature file into a test file.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.feature"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
