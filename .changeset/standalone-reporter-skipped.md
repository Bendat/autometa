---
"@autometa/cli": patch
---

`autometa run --standalone` reports a scenario that ended pending as skipped, with its reason, instead of passed. This covers a scenario whose node `requires` a variable the profile does not set, and a step that calls `skip(reason)`. It prints `○ Scenario: ...` with `Reason: ...` under it, counts it under `Skipped` and not `Passed`, and the exit code stays `0` when nothing failed, as Vitest and Playwright already show it. Before, a CI job with a missing secret printed `✓` and `Passed: 2` for both scenarios of a gated group. The standalone runtime now implements `skipCurrentTest`, the call the executor makes at the end of such a scenario.
