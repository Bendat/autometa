import { defineConfig } from "@autometa/autometa/config";

// The fixture is a project of its own: the integration test runs the built CLI from this folder, so this config is the one
// that loads, not the café's. Three files run in parallel; `closing.feature` is named here and `counting.feature` carries
// the `@serial` tag, so both run last and alone.
export default defineConfig({
  default: {
    runner: "standalone",
    roots: { features: ["features"], steps: ["suite.ts"] },
    test: { serial: ["features/closing.feature"] },
  },
});
