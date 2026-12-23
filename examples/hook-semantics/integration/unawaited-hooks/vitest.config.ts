import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    include: ["features/**/*.feature"],
    server: {
      deps: {
        external: [/node_modules/],
      },
    },
  },
});
