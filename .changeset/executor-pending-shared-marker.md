---
"@autometa/executor": patch
---

A pending scenario is recognised across two copies of the package. The marker of `ScenarioPendingError` is a registered symbol, so a scenario a suite tree skips is reported as skipped under Playwright's loader, which holds an ES module and a CommonJS copy.
