# @autometa/events (v1 draft)

Autometa's event bus coordinates feature, rule, scenario, example, background, step, and hook lifecycles during a test run. The v1 rewrite introduces a richer taxonomy so runners can react to each Gherkin stage explicitly and attach structured context to their hooks.

## Hook Vocabulary

`HookKind` now exposes per-stage before/after hooks in addition to runner-level setup/teardown:

- `beforeFeature` / `afterFeature`
- `beforeRule` / `afterRule`
- `beforeScenario` / `afterScenario`
- `beforeScenarioOutline` / `afterScenarioOutline`
- `beforeExample` / `afterExample`
- `beforeBackground` / `afterBackground`
- `beforeStep` / `afterStep`
- `setup` / `teardown`
- `custom`

Each hook descriptor can include the feature, rule, scenario, outline, example, background, or step it targets so downstream tooling can scope side effects precisely.

## Event Payloads

Lifecycle events follow the same granularity (`feature.*`, `rule.*`, `scenario.*`, `scenarioOutline.*`, `example.*`, `background.*`, `step.*`). They carry the originating pickles, references, and metadata required to trace execution across async boundaries.

The dispatcher guarantees in-order delivery. Emitters construct canonical payloads with generated IDs and timestamps so subscribers always receive comparable shapes regardless of the underlying runner.

## Migration Notes

Legacy `beforeEach`/`afterEach` and `beforeAll`/`afterAll` handlers must be remapped to the explicit stage hooks above. Packages awaiting migration (e.g. `@autometa/scopes`, `@autometa/test-builder`) should budget time to adopt the new event names when they move onto the v1 stack.

## Test listeners

`registerTestListener(listener)` subscribes the `onFeatureStarted`, `onScenarioCompleted`, `onStepCompleted` (and so on) methods of a listener. Handlers are called with the listener as `this`, so a class instance with fields or `#private` state works without binding. Feature events carry the feature file path as `event.feature.uri`.

### Skipped scenarios

A scenario that will not run (excluded by the tag filter, carrying `@skip` when the filter excludes it, or in skip mode) still emits `scenario.started` and `scenario.completed` (`example.*` for an outline row) with `metadata.status: "skipped"` and `metadata.reason`: `"tag-filter"`, `"skip-tag"` or `"skip-mode"` (type `ScenarioSkipReason`). `feature.started` and `feature.completed` fire even when every scenario of the feature is skipped. A listener that used to re-read the feature file, or run an end-of-run reporter, to find skipped work can use these events instead.

```ts
registerTestListener({
  async onScenarioCompleted({ event }) {
    if (event.metadata?.status === "skipped") {
      await postSkip(event.pickle.name, event.metadata.reason);
    }
  },
});
```

### Listener errors

A listener that throws, or rejects, does not fail the hook or test that emitted the event, and the listeners after it still run. The first failure of each listener is warned about once (`process.emitWarning`, code `AUTOMETA_LISTENER_FAILED`, naming the listener, the event type and the error message), and every failure is published as an `error` event (`phase: "runner"`, `metadata.source: "listener"`). A failing `onError` listener is only warned about, so it cannot loop.

- `registerTestListener(listener, { strict: true })` opts a listener back in to failing the run: its errors propagate into the emitting hook or test, as before.
- `registerTestListener(listener, { name: "testrail" })` names the listener in the warning; the default is its constructor name.
- `dispatcher.subscribe(type, subscriber, options)` isolates a raw subscriber the same way and takes the same `strict` and `name` options, plus `owner` to group subscriptions under one warning.

There is no run-level end event (use a host-runner reporter for run-wide work). Migrating a v0 `EventSubscriber`? See "Migrating a v0 event subscriber" in the Events reference of the documentation website.
