import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// The date scenarios compare UTC and local calendar days, so pin a zone west of
// UTC. Forked workers inherit it from this process.
process.env.TZ = "America/New_York";

export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    pool: "forks",
    include: ["features/**/*.feature"],
    server: {
      deps: {
        external: [/node_modules/],
        // uuid ships ESM in a CJS package, so it must be inlined.
        inline: ["uuid"],
      },
    },
  },
});
