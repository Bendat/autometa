---
"@autometa/jest-transformer": major
---

Remove the legacy transformer and the builder from the Jest transformer (D-67). The `legacy` transformer option, `JestTransformerOptions.legacy` and `AUTOMETA_JEST_LEGACY` are gone, and so is the generated code that called `CucumberRunner.setSteps`: every feature goes through the project model and the suite tree's environment. `jiti` is no longer a dependency. See the migration guide (`getting-started/migration-v1`, "If you wrote rc builder code").
