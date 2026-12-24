// #region config-import
import { defineConfig } from "@autometa/autometa/config";
// #endregion

// #region config
export default defineConfig({
  default: {
    // #region config-runner
    // The host `autometa run` starts when no flag says otherwise. `--standalone` runs Autometa's own.
    runner: "vitest",
    // #endregion
    // #region config-roots
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
    },
    // #endregion
    // #region config-test
    // A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
    test: { retries: 2, timeout: "30s" },
    // #endregion
    // #region config-groups
    modules: {
      stepScoping: "scoped",
      // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
      // and loyalty. A feature that sits directly in src/features is the root's.
      discover: "src/features",
    },
    // #endregion
    // #region config-mask
    // A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
    reporting: { mask: { fields: ["**.customer"] } },
    // #endregion
    // #region config-openapi
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
    // #endregion
  },
  // #region config-profile
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
  // #endregion
});
// #endregion
