---
"@autometa/config": minor
"@autometa/executor": minor
"@autometa/events": minor
"@autometa/messages": minor
"@autometa/project": minor
"@autometa/cli": minor
"@autometa/report": minor
---

Run a scenario many times: `test.repeat` (a whole number, `1` by default; `autometa run --repeat <n>` and the `AUTOMETA_REPEAT` environment variable override it) runs each scenario that many times in one run, one repetition after another inside the host's one test. Each repetition gets a new world, new scenario fixtures and its own `Before` and `After` hooks, retries apply inside each repetition (the attempt starts at `0` in each), and each example row of an outline is repeated by itself. **Every repetition must pass**: the scenario fails when one does not, after all of them ran, and the host's test fails with the first failing repetition's error. A repetition that ends `skipped` or `pending` ends the scenario with that status. `test.timeout` is required above `1`, as it is for retries, and bounds each attempt: without one the config is refused with `AM1022` (exit code 2).

- `@autometa/executor` exports `resolveRepeat`, `assertRepeatHasTimeout`, `REPEAT_ENV_VAR`, and the one rule that turns repetitions into a verdict, `reduceRepetitions` (with `countRepetitions` and `endsRepeating`).
- `@autometa/events`: `scenario.started` gains an optional `metadata` with `attempt` and `repeat`; `scenario.started` and `scenario.completed` of a repeated scenario carry `repeat: { index, of }` (`index` is zero-based), and the scenario's last `scenario.completed` has `outcome.repeat: { of, passed, failed, other }`, `outcome.attempts` over every repetition and `outcome.flaky` when it passed and any repetition needed a retry.
- `@autometa/messages`: a repeated scenario is one `testCase` for each repetition, all with the scenario's `pickleId`. The scenario-outcome record gains an optional `repeat: { index, of }` on every repetition's last attempt, with the counts (`passed`, `failed`, `other`) on the scenario's last. The terminal report says `(5 of 5 passed)` or `(3 of 20 failed)` and shows the block of the first repetition that failed, and `(flaky)` without an attempt number for a repeated scenario that needed a retry.
- `@autometa/cli`: `autometa run --repeat <n>`; `ScenarioReport` gains `repeat`. A repeated scenario is one scenario in the summary.
- `@autometa/project`: a `behaviour/repeat` conformance project.
- `@autometa/report`: a repeated scenario is one scenario with its repetition counts (a *3 of 20 failed* mark), its status the verdict over its repetitions, its steps those of the first repetition that did not pass, and one point in the history.
