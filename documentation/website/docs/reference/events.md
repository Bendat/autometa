---
sidebar_position: 6
---

# Events (test listeners)

Autometa can emit lifecycle events (feature/scenario/step/hook, status transitions, and errors). You can subscribe to these events to build custom reporting, debug logging, or integrations.

## Enable events

Add one or more modules to `events` in your `autometa.config.ts`. These modules are loaded for side effects (they should register listeners when imported).

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features/**/*.feature"],
      steps: ["src/steps"],
    },
    events: ["src/support/autometa.events.ts"],
  },
});
```

## Listener modules

The simplest API is `registerTestListener`, which calls method-style handlers for each event type.

```ts title="src/support/autometa.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onScenarioStarted({ event }) {
    console.log(`[scenario] start: ${event.scenario.name}`);
  },
  onStepCompleted({ event }) {
    const status = event.metadata?.status ?? "unknown";
    console.log(`[step] ${event.step.keyword}${event.step.text} (${status})`);
  },
  onError({ event }) {
    console.error(`[error] phase=${event.phase}`, event.error);
  },
});
```

## Emitted events

Autometa emits these event types:

- `feature.started` / `feature.completed`
- `rule.started` / `rule.completed`
- `scenarioOutline.started` / `scenarioOutline.completed`
- `example.started` / `example.completed`
- `scenario.started` / `scenario.completed`
- `background.started` / `background.completed`
- `step.started` / `step.completed`
- `hook.started` / `hook.completed`
- `status.changed`
- `error`

All events are delivered as an `EventEnvelope` with a monotonically increasing `sequence` field.

## Step and scenario payloads

The executor attaches typed `metadata` to step and scenario events. Listener handlers registered with `registerTestListener` receive these types, so no casts are needed. Every key is optional in the type (other producers and custom keys stay valid), but the executor always sets the keys listed below.

### Step events

| Key | Event | Description |
| --- | --- | --- |
| `index` | started, completed | Zero-based index of the step within the scenario. |
| `args` | started, completed | Arguments resolved from the step expression (after parameter-type transforms), exactly as passed to the handler. `[]` for steps without parameters and for skipped steps. |
| `status` | completed | `"passed"`, `"failed"` or `"skipped"`. |
| `durationMs` | completed | Time spent in the step handler in milliseconds. Before/after step hooks are not included. `0` for skipped steps. |
| `error` | completed | The thrown error. Only present when `status` is `"failed"`. |

If the step text does not match its definition, `step.started` is still emitted (with `args: []`) followed by a failed `step.completed` carrying the error.

When a step fails, or goes pending, the remaining steps of the scenario never run. Each of them still receives a `step.started` / `step.completed` pair, with `status: "skipped"`, `durationMs: 0` and `args: []`. These events are emitted after the `step.completed` of the step that caused them.

```ts
registerTestListener({
  onStepCompleted({ event }) {
    const { status, durationMs, args, error } = event.metadata ?? {};
    report(event.step.text, status, durationMs, args, error);
  },
});
```

### Scenario events

`scenario.completed`, `example.completed` and `status.changed` carry:

| Key | Description |
| --- | --- |
| `status` | `"passed"`, `"failed"`, `"skipped"` or `"pending"`. |
| `durationMs` | Wall-clock duration of the scenario, hooks included. |
| `error` | The error that failed the scenario. Only present on failure. |
| `result` | The raw execution result. Kept for backwards compatibility. |

## Step-grouped console output

Set `logging.groupSteps` to wrap every step in `console.group` so anything logged by a step handler is indented under the step's keyword and text:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    logging: { groupSteps: true },
  },
});
```

The group is opened immediately before the step handler runs and closed afterwards, including when the step fails. Hooks run outside the group. The option is off by default.

## Dependency injection in listeners

Event handlers receive a `resolve` function that provides access to the DI container. This allows listeners to use shared services without manual wiring.

```ts title="src/support/autometa.events.ts"
import { registerTestListener } from "@autometa/events";
import { createToken } from "@autometa/injection";

// Define or import your tokens
const LoggerToken = createToken<Logger>("Logger");
const MetricsToken = createToken<MetricsService>("Metrics");

registerTestListener({
  onScenarioStarted({ event, resolve }) {
    const logger = resolve(LoggerToken);
    const metrics = resolve(MetricsToken);

    logger.info(`Starting: ${event.scenario.name}`);
    metrics.increment("scenarios.started");
  },

  onStepCompleted({ event, resolve }) {
    const metrics = resolve(MetricsToken);
    metrics.timing("step.duration", event.metadata?.durationMs ?? 0);
  },

  onError({ event, resolve }) {
    const logger = resolve(LoggerToken);
    logger.error(`Error in ${event.phase}`, event.error);
  },
});
```

The `resolve` function uses the same container as your step definitions, so services registered there are available to listeners.

## Event tags

Events can be tagged for categorization and filtering. Tags are passed through the `EventEnvelope` and can be accessed by listeners.

```ts title="src/support/autometa.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onScenarioStarted({ event, tags }) {
    // Access tags passed with this event
    if (tags.includes("smoke")) {
      console.log(`[smoke-test] ${event.scenario.name}`);
    }
  },

  onStepCompleted({ event, tags }) {
    // Tags can be used for conditional logging or filtering
    if (tags.includes("critical") && event.metadata?.status === "failed") {
      // Alert on critical failures
    }
  },
});
```

Tags are passed when emitting events via the `EventEmitter`:

```ts
import { EventEmitter } from "@autometa/events";

const emitter = new EventEmitter(dispatcher);

await emitter.scenarioStarted({
  feature: featureRef,
  scenario: scenarioRef,
  pickle: pickle,
  tags: ["smoke", "critical"], // Pass tags here
});
```

Tags enable:
- Conditional processing based on test type (smoke, regression, integration)
- Filtering events for specific reporters or loggers
- Routing events to different handlers based on category
- Metadata-driven test execution strategies

