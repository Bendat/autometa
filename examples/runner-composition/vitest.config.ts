import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// Runs the same shared http features under Vitest, the runner the config names by default: `pnpm run test:vitest`.
// The Brew Buddy API must be running (`examples/.api`), as for the standalone run.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: [
      "../.features/http/http-client.feature",
      "../.features/http/lifecycle-hooks.feature",
    ],
    hookTimeout: 30_000,
    testTimeout: 30_000,
    server: {
      deps: {
        // Externalize node_modules, and inline uuid: it ships ESM in a CJS package.
        external: [/node_modules/],
        inline: ["uuid"],
      },
    },
  },
});
