// #region vitest-config
import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// The `component` kind runs here. The plugin takes its step files from the environment `autometa run -e` selected.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["src/features/**/*.feature"],
  },
});
// #endregion
