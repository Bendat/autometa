---
"@autometa/vitest-plugins": major
---

Remove the legacy transform and the builder from the Vitest plugin (D-67). `autometa({ legacy })` and `AUTOMETA_VITEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `autometa()` takes no options, and `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
