---
"@autometa/executor": patch
---

After hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`) now all run even when an earlier After hook throws. Errors are aggregated and rethrown after every hook has run; Before hooks remain fail-fast. Scope worlds are also disposed when a feature, rule or outline teardown hook fails.
