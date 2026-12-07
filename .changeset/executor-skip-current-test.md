---
"@autometa/executor": minor
"@autometa/vitest-executor": minor
"@autometa/playwright-executor": minor
---

A scenario that ends pending (a `requires` its environment does not meet, or a pending step) is reported as skipped on Vitest and Playwright, with the reason, where it showed as passed. `ExecutorRuntime` gains an optional `skipCurrentTest`, which the executor calls once the scenario's events are out. Jest has no way to skip a running test and still shows the scenario as passed; the scenario events report it as skipped.
