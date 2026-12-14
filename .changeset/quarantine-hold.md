---
"@autometa/executor": minor
"@autometa/project": minor
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/vitest-executor": patch
"@autometa/jest-executor": patch
"@autometa/playwright-executor": patch
"@autometa/vitest-plugins": patch
"@autometa/jest-transformer": patch
"@autometa/playwright-loader": patch
"@autometa/report": patch
---

A scenario that `autometa.quarantine.json` names now runs, and a failure the entry holds does not fail the run. Its status stays `failed`: the step is `FAILED` in the Messages stream, and the scenario-outcome record carries a `quarantine` object (`state`, `reason`, `owner`, `since`, `expires`, `issue`). The host's test does not fail: Vitest and Playwright skip it, Jest passes it with a warning, and the standalone runtime counts it under `Held`, apart from `Passed` and `Failed`, with a closing list of what is held and what can go. A flaky scenario is held too. A scenario that passes first time in every repetition holds nothing: a warning, `AM7005`, and under `autometa run --strict` (now also `AUTOMETA_STRICT=1` for the scenarios) it fails with `AM7005`. A dry run applies no entry. The report draws a `quarantined` mark. `@autometa/project/testing` gains `ExpectedScenario.byHost` and two conformance projects for the hold.
