---
"@autometa/executor": major
"@autometa/config": minor
"@autometa/events": minor
"@autometa/messages": minor
"@autometa/project": minor
"@autometa/cli": minor
"@autometa/vitest-executor": patch
"@autometa/jest-executor": patch
"@autometa/playwright-executor": patch
---

Retries are Autometa's, and a scenario that passes on a retry is **flaky**. `test.retries` (a whole number, `0` by default; `autometa run --retries <n>` and the `AUTOMETA_RETRIES` environment variable override it) runs a scenario that fails again, inside the host's one test, up to that many more times. Each attempt gets a new world, new scenario fixtures and its own `Before` and `After` hooks; feature, worker and run scope are untouched. Only a failure is retried: not a skipped or pending scenario, not one a step ended with no verdict, and not a failure that is a diagnostic (an undefined step, a missing fixture). The scenario's outcome is `{ status: "passed", attempts: 2, flaky: true }` when it passed after a failed attempt, and a flaky scenario never fails the run. `test.timeout` is required with retries and bounds each attempt: without one the config is refused with the new `AM1022` (exit code 2).

**Breaking, `@autometa/executor`:** `ExecutorRuntime.retry` is removed, with its three implementations in the Vitest, Jest and Playwright executors (Vitest has no `it.retry`, Playwright's was empty, and the executor never called any of them). A host's own retries still work as the host defines them and are not measured. A runtime that implemented `retry` should drop it.

- `@autometa/executor` also exports `resolveRetries`, `assertRetriesHaveTimeout`, `RETRIES_ENV_VAR` and `RETRIES_ERROR_CODE`, and `ExecutionTimeoutError` has a `"scenario"` subject.
- `@autometa/events`: `scenario.completed` and `example.completed` carry `attempt` and `willBeRetried` when scenarios are retried, and `outcome` (with `flaky`) on the last attempt only.
- `@autometa/messages`: `testCaseStarted.attempt` follows the executor's numbering, `testCaseFinished.willBeRetried` is `true` on an attempt that was followed by another, and the scenario-outcome record gains the optional `attempts` and `flaky` fields (and `status` may be `passed` or `failed`). A flaky pass is written as `{ "version": 1, "status": "passed", "attempts": 2, "flaky": true }`.
- `@autometa/cli`: `autometa run --retries <n>`; `RuntimeSummary` gains `flaky` (counted in `passed` too) and `ScenarioReport` gains `attempts` and `flaky`. The terminal summary does not show the count yet.
- `@autometa/project`: a `behaviour/retries` conformance project.
