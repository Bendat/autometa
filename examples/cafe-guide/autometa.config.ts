// #region config-import
import { defineConfig } from "@autometa/autometa/config";
// #endregion

// #region config
export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/features", "src/groups"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    // #region config-test
    // A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
    test: { retries: 2, timeout: "30s" },
    // #endregion
    // #region config-groups
    modules: {
      stepScoping: "scoped",
      groups: {
        orders: { root: "src/groups/orders", modules: ["refusals"] },
        loyalty: { root: "src/groups/loyalty", modules: [] },
      },
    },
    // #endregion
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // #region config-profile
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
  // #endregion
});
// #endregion
