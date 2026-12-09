---
"@autometa/cli": patch
"@autometa/messages": patch
---

`autometa run --standalone --format messages` now describes a suite-tree project's definitions. Each `stepDefinition` and `hook` message carries a `sourceReference` with the project-relative file and line (it was empty for steps and absolute for hooks), under the id the executor reports, so `stepDefinitionIds` and `hookId` in the test cases resolve. Each definition is written once instead of once per feature, and the hooks the tree's executor registers for itself are no longer written as empty `BEFORE_TEST_RUN` and `AFTER_TEST_RUN` hooks. `DefinitionCatalogue` in `@autometa/messages` gains an optional `internalHooks` list of hook ids whose events are left out. Builder projects are unchanged.
