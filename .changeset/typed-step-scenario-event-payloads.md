---
"@autometa/events": minor
"@autometa/executor": minor
---

### @autometa/events

- Add `StepEventMetadata` and `ScenarioEventMetadata` types (`index`, `status`, `durationMs`, `args`, `error`) and use them for `metadata` on step, scenario, example and status events; arbitrary extra keys are still accepted
- Split `StepEvent`, `ScenarioLifecycleEvent` and `ExampleLifecycleEvent` into `*StartedEvent` / `*CompletedEvent` members of a union, and type the `registerTestListener` handlers (`onStepStarted`, `onStepCompleted`, `onScenarioCompleted`, ...) accordingly

### @autometa/executor

- `step.started` now carries the resolved step `args`; `step.completed` carries `status`, `durationMs`, `args` and, for failures, `error`
- Steps skipped after a failure or a pending step now emit `step.started` / `step.completed` with `status: "skipped"`
- `scenario.completed`, `example.completed` and `status.changed` metadata now include `status`, `durationMs` and `error` alongside the existing `result`
- Add opt-in `logging.groupSteps` support: step output is wrapped in `console.group(<keyword> <text>)`
