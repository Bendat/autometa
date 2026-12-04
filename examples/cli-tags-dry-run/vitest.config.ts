import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// Used when `autometa run` delegates to Vitest (the default for runner: "vitest").
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["features/**/*.feature"],
    server: {
      deps: {
        external: [/node_modules/],
        // uuid ships ESM in a CJS package, so it must be inlined
        inline: ["uuid"],
      },
    },
  },
});
