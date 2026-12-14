// #region vitest-config
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["src/**/*.feature"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
// #endregion
