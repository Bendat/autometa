---
"@autometa/cli": patch
---

`autometa run --standalone` reports every scenario that ended pending as skipped, with its reason, instead of passed. That covers a scenario with a `Pending(...)` or `ToDo(...)` step, a step that calls `skip(reason)`, and a scenario whose node `requires` a variable the profile does not set. It prints `○ Scenario: ...` with `Reason: ...` under it and counts it under `Skipped`, not `Passed`. The exit code stays `0` when nothing failed, as Vitest and Playwright already show it. Before, a CI job with a missing secret printed `✓` and `Passed: 2` for both scenarios of a gated group. The `Pending:` count is now only for scenarios declared pending in their scope and for dry runs. A skipped scenario no longer prints its hook output, which is shown for failed scenarios only. The standalone runtime now implements `skipCurrentTest`, the call the executor makes at the end of such a scenario.
