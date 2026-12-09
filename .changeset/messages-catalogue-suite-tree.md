---
"@autometa/cli": patch
"@autometa/project": patch
---

`autometa run --standalone --format messages` now describes a suite-tree project's definitions. Each `stepDefinition` and `hook` message carries a `sourceReference` with the project-relative file and line (it was empty for steps and absolute for hooks), under the id the executor reports, so `stepDefinitionIds` and `hookId` in the test cases resolve. Each definition is written once instead of once per feature. The hooks the tree's executor registers for itself (scenario cleanups, the feature's store and cleanups) keep one id each across features and are written as named hooks (`Autometa: scenario cleanups`, `Autometa: feature store`, `Autometa: feature cleanups`) with an empty `sourceReference`, so a cleanup that throws shows as a failed hook step. Builder projects are unchanged.
