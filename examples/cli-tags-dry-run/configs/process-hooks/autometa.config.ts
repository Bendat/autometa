import { defineConfig } from "@autometa/autometa/config";

// A project of its own, in its own folder: a suite whose feature and process hooks fail when a playbook asks them to.
// With nothing asked the run is green; the tests in integration/process-hook-failures.test.ts name the hook with
// PLAYBOOK_FAIL, so the example's normal green run never meets it.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps/suite.ts"] },
    test: { timeout: [30, "s"] },
  },
});
