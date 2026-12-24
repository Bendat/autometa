import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts", "src/glue/**/node.ts", "src/glue/**/*.steps.ts"],
    },
    // A scenario that fails is run again, up to twice. One that passes on a retry is reported as flaky.
    test: { retries: 2, timeout: "30s" },
    modules: {
      stepScoping: "scoped",
      // Each folder of src/features is a group, and each folder inside one is a module: orders, with counter and takeaway,
      // and loyalty. A feature that sits directly in src/features is the root's.
      discover: "src/features",
    },
    // A customer's name is personal: wherever Autometa writes a request, a response or a failed check, it is hidden.
    reporting: { mask: { fields: ["**.customer"] } },
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
