---
"@autometa/playwright-loader": major
---

Remove the legacy bridge and the builder from the Playwright loader (D-67). `AUTOMETA_PLAYWRIGHT_LEGACY` and the legacy bridge generator (`generateLegacyBridgeCode`, `PLAYWRIGHT_LEGACY_ENV_VAR`, the `BridgeCodeOptions` type, with its `jiti` and `fast-glob` discovery of step files) are gone: every feature goes through the project model and the suite tree's environment, and the generated code no longer calls `CucumberRunner.setSteps`. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
