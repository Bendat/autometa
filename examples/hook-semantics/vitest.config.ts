import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// Runs the fixture features directly: `pnpm run features`.
// Several scenarios fail on purpose (tagged @expected-failure); the
// integration test in ./integration asserts how they fail.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["features/**/*.feature"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    server: {
      deps: {
        external: [/node_modules/],
        // uuid ships ESM in a CJS package, so it must be inlined
        inline: ["uuid"],
      },
    },
  },
});
