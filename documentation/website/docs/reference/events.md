---
sidebar_position: 6
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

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

The simplest API is `registerTestListener`, which calls method-style handlers for each event type. Handlers run with the listener as `this`, so you can register a class instance as well as a plain object.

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

The executor attaches typed `metadata` to step and scenario events. Handlers registered with `registerTestListener`
receive these types (`StepEventMetadata`, `ScenarioEventMetadata`), so no casts are needed. Every key is optional in
the type (other producers and custom keys stay valid), but the executor always sets the keys listed below.

### Step events

`step.started` and `step.completed` (`StepStartedEvent`, `StepCompletedEvent`) carry the step (`event.step.keyword`,
`event.step.text`), the scenario (`event.scenario`, `event.pickle`), the feature and, inside a `Rule`, the rule. Their
`metadata`:

| Key | Event | Type | Description |
| --- | --- | --- | --- |
| `index` | started, completed | `number` | Zero-based index of the step within the scenario. Background steps come first. |
| `args` | started, completed | `readonly unknown[]` | Arguments resolved from the step expression (after parameter-type transforms), exactly as passed to the handler. Already present on `step.started`. `[]` for steps without parameters and for skipped steps. |
| `status` | completed | `"passed" \| "failed" \| "skipped"` | Outcome of the step. |
| `durationMs` | completed | `number` | Time spent in the step handler in milliseconds. Before/after step hooks are not included. `0` for skipped steps. |
| `error` | completed | `unknown` | The thrown error. Only present when `status` is `"failed"`. |

Special cases:

- **Skipped steps.** When a step fails, or goes pending, the remaining steps of the scenario never run. Each of them
  still receives a `step.started` / `step.completed` pair with `status: "skipped"`, `durationMs: 0`, `args: []` and no
  `error`. These events are emitted after the `step.completed` of the step that caused them, so a reporter can show
  every step of every scenario. A failing Background step skips every scenario step.
- **Pending steps.** A `Pending(...)` step and the steps after it are reported as `skipped`, with no error; the
  scenario is reported as `pending`, not `failed`.
- **Arguments that cannot be converted.** If a parameter type's `transform` throws, `step.started` is still emitted
  (with `args: []`), followed by a failed `step.completed` carrying the transform's error. The handler never runs.
- **Undefined steps.** A step with no matching definition fails at run time like any other step: `step.started`
  (`args: []`), then a failed `step.completed` whose error message starts with `No step definition matched`.

### Scenario events

`scenario.completed`, `example.completed` and `status.changed` carry:

| Key | Type | Description |
| --- | --- | --- |
| `status` | `"passed" \| "failed" \| "skipped" \| "pending"` | Final status of the scenario. |
| `durationMs` | `number` | Wall-clock duration of the scenario, hooks included. |
| `error` | `unknown` | The error that failed the scenario. Only present on failure. |
| `result` | `unknown` | The raw execution result. Kept for backwards compatibility. |

Each row of a `Scenario Outline` is reported as its own scenario. Its `scenario.completed` is followed by an
`example.completed` with the same `status` and `durationMs`.

### Worked example: a step reporter

A listener that turns step and scenario events into JSON lines, the way a test-management or dashboard reporter
would:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
	default: {
		runner: "vitest",
		roots: { features: ["./features"], steps: ["./steps"] },
		events: ["./support/step-reporter.events.ts"], // loaded for side effects
	},
});
```

```ts title="support/step-reporter.events.ts"
import { appendFileSync } from "node:fs";
import {
	registerTestListener,
	type ScenarioEventMetadata,
	type StepCompletedEvent,
	type StepStartedEvent,
} from "@autometa/events";

const reportFile = process.env.STEP_REPORT_FILE ?? "step-report.jsonl";
const write = (record: object) => appendFileSync(reportFile, `${JSON.stringify(record)}\n`);

const describeError = (error: unknown) =>
	error === undefined
		? undefined
		: error instanceof Error
			? { name: error.name, message: error.message }
			: { name: typeof error, message: String(error) };

const stepFields = (event: StepStartedEvent | StepCompletedEvent) => ({
	scenario: event.pickle.name,
	index: event.metadata?.index, // number | undefined
	keyword: event.step.keyword.trim(),
	text: event.step.text,
	args: event.metadata?.args, // readonly unknown[] | undefined
});

const outcome = (metadata: ScenarioEventMetadata | undefined) => ({
	status: metadata?.status, // "passed" | "failed" | "skipped" | "pending" | undefined
	durationMs: metadata?.durationMs,
	...(metadata?.error !== undefined ? { error: describeError(metadata.error) } : {}),
});

registerTestListener({
	onScenarioStarted({ event }) {
		write({
			kind: "scenario.started",
			feature: event.feature.name,
			...(event.rule ? { rule: event.rule.name } : {}),
			scenario: event.pickle.name,
		});
	},
	onStepStarted({ event }) {
		write({ kind: "step.started", ...stepFields(event) });
	},
	onStepCompleted({ event }) {
		const { status, durationMs, error } = event.metadata ?? {};
		// status: "passed" | "failed" | "skipped"; error only when status is "failed"
		write({
			kind: "step.completed",
			...stepFields(event),
			status,
			durationMs,
			...(error !== undefined ? { error: describeError(error) } : {}),
		});
	},
	onScenarioCompleted({ event }) {
		write({ kind: "scenario.completed", scenario: event.pickle.name, ...outcome(event.metadata) });
	},
	onExampleCompleted({ event }) {
		write({ kind: "example.completed", scenario: event.pickle.name, ...outcome(event.metadata) });
	},
});
```

The steps use a custom `{price}` parameter type, so you can see that `args` holds the transformed values:

```ts title="steps/checkout.steps.ts"
import { CucumberRunner } from "@autometa/core/runner";
import type { ParameterTypeDefinition } from "@autometa/core";

interface Price {
	readonly amount: number;
	readonly currency: "GBP";
}

interface CheckoutWorld {
	lines: { item: string; quantity: number; unitPrice: Price }[];
}

const price: ParameterTypeDefinition<CheckoutWorld> = {
	name: "price",
	pattern: /£\S+/,
	transform: (value: unknown): Price => {
		const amount = Number(String(value).slice(1));
		if (!Number.isFinite(amount)) {
			throw new Error(`"${String(value)}" is not a price`);
		}
		return { amount, currency: "GBP" };
	},
};

export const stepsEnvironment = CucumberRunner.builder()
	.expressionMap<{ price: Price }>()
	.withWorld<CheckoutWorld>(() => ({ lines: [] }))
	.parameterTypes([price])
	.steps();

const { Given, When, Then } = stepsEnvironment;

Given("a basket for {string}", (customer: string, world: CheckoutWorld) => {
	console.log(`opening a basket for ${customer}`);
	world.lines = [];
});

When("I add {int} {string} at {price}", (quantity: number, item: string, unitPrice: Price, world: CheckoutWorld) => {
	console.log(`adding ${quantity} x ${item}`);
	world.lines.push({ item, quantity, unitPrice });
});

When("the payment provider declines the card", () => {
	console.log("contacting the payment provider");
	throw new Error("Card declined by the payment provider");
});

Then("the basket total is {price}", (expected: Price, world: CheckoutWorld) => {
	const total = world.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice.amount, 0);
	if (total !== expected.amount) {
		throw new Error(`Expected a total of £${expected.amount} but it was £${total}`);
	}
});

Then("a receipt is emailed", () => undefined);
```

```gherkin title="features/checkout.feature"
Feature: Checkout reporting

  Background:
    Given a basket for "Ada"

  Scenario: Paying for a basket
    When I add 2 "flat white" at £3.50
    Then the basket total is £7.00

  Scenario: A failing step skips the rest of the scenario
    When I add 1 "latte" at £3.00
    And the payment provider declines the card
    Then the basket total is £3.00
    And a receipt is emailed
```

The report for the passing scenario (durations vary). The Background step is index `0`, and `{price}` arguments
appear as transformed objects:

```json
{"kind":"scenario.started","feature":"Checkout reporting","scenario":"Paying for a basket"}
{"kind":"step.started","scenario":"Paying for a basket","index":0,"keyword":"Given","text":"a basket for \"Ada\"","args":["Ada"]}
{"kind":"step.completed","scenario":"Paying for a basket","index":0,"keyword":"Given","text":"a basket for \"Ada\"","args":["Ada"],"status":"passed","durationMs":0.21}
{"kind":"step.started","scenario":"Paying for a basket","index":1,"keyword":"When","text":"I add 2 \"flat white\" at £3.50","args":[2,"flat white",{"amount":3.5,"currency":"GBP"}]}
{"kind":"step.completed","scenario":"Paying for a basket","index":1,"keyword":"When","text":"I add 2 \"flat white\" at £3.50","args":[2,"flat white",{"amount":3.5,"currency":"GBP"}],"status":"passed","durationMs":0.12}
{"kind":"step.started","scenario":"Paying for a basket","index":2,"keyword":"Then","text":"the basket total is £7.00","args":[{"amount":7,"currency":"GBP"}]}
{"kind":"step.completed","scenario":"Paying for a basket","index":2,"keyword":"Then","text":"the basket total is £7.00","args":[{"amount":7,"currency":"GBP"}],"status":"passed","durationMs":0.05}
{"kind":"scenario.completed","scenario":"Paying for a basket","status":"passed","durationMs":2.4}
```

For the failing scenario, the failed step carries the error, and every step after it gets a skipped pair, emitted
after the failure:

```json
{"kind":"step.completed","scenario":"A failing step skips the rest of the scenario","index":2,"keyword":"And","text":"the payment provider declines the card","args":[],"status":"failed","durationMs":0.3,"error":{"name":"Error","message":"Card declined by the payment provider"}}
{"kind":"step.started","scenario":"A failing step skips the rest of the scenario","index":3,"keyword":"Then","text":"the basket total is £3.00","args":[]}
{"kind":"step.completed","scenario":"A failing step skips the rest of the scenario","index":3,"keyword":"Then","text":"the basket total is £3.00","args":[],"status":"skipped","durationMs":0}
{"kind":"step.started","scenario":"A failing step skips the rest of the scenario","index":4,"keyword":"And","text":"a receipt is emailed","args":[]}
{"kind":"step.completed","scenario":"A failing step skips the rest of the scenario","index":4,"keyword":"And","text":"a receipt is emailed","args":[],"status":"skipped","durationMs":0}
{"kind":"scenario.completed","scenario":"A failing step skips the rest of the scenario","status":"failed","durationMs":3.1,"error":{"name":"Error","message":"Card declined by the payment provider"}}
```

A catch-all `onEvent` handler receives every event as the `TestEvent` union; checking `type` narrows it, so
`metadata` is typed there too:

```ts
import { registerTestListener } from "@autometa/events";

registerTestListener({
	onEvent({ event }) {
		if (event.type === "step.completed" && event.metadata?.status === "failed") {
			console.error(`FAILED: ${event.step.keyword.trim()} ${event.step.text}`);
		}
	},
});
```

## Migrating a v0 event subscriber

In v0, an events module default-exported a class implementing `EventSubscriber`, with `@Bind` on each handler. In the
RC, an events module is imported for its side effects and registers a listener object with `registerTestListener`.
There is no default-export contract. Handlers are called with the listener as `this`, so a class instance with fields
and private state works without `@Bind`.

| v0 | RC |
| --- | --- |
| `export default class X implements EventSubscriber` | `registerTestListener(new X())` at module level in a side-effect module listed in `events` |
| `@Bind` on each handler | Not needed: handlers run with the listener as `this` |
| `onFeatureStart` / `onFeatureEnd` | `onFeatureStarted` / `onFeatureCompleted` |
| `onScenarioStart` / `onScenarioEnd` | `onScenarioStarted` / `onScenarioCompleted` |
| `onStepStart` / `onStepEnd` | `onStepStarted` / `onStepCompleted` |
| `title` (feature) | `event.feature.name` |
| `title` (scenario) | `event.scenario.name` or `event.pickle.name` |
| `title`, `keyword` (step) | `event.step.text`, `event.step.keyword` |
| `tags` | `envelope.tags` or `event.pickle.tags` (feature, rule and scenario tags combined); `event.feature.tags` for the feature's own tags |
| `path` | `event.feature.uri` |
| `status` | `event.metadata.status` (step: `passed`, `failed`, `skipped`; scenario: also `pending`) |
| `error` | `event.metadata.error` (only present when `status` is `failed`) |
| `args` | `event.metadata.args`: the resolved arguments, so a `DataTable` instance is there when the step takes one |
| `table.asJson()` | The `DataTable` instance from `event.metadata.args` (`table.hashes()` gives one object per row keyed by the header; `table.raw()` the grid), or the raw rows (`string[][]`) as `envelope.table`. The RC `DataTable` has no `asJson()` |

### Before and after: posting results to a test-management API

A v0 subscriber that remembers the feature path, collects step results and posts one result per scenario:

```ts title="v0: __subscribers__/results.subscribe.ts"
import { Bind } from "@autometa/bind";
import type { EventSubscriber } from "@autometa/events"; // v0

export default class ResultsSubscriber implements EventSubscriber {
	private featurePath = "";
	private caseId?: string;
	private steps: { text: string; status: string; table?: unknown }[] = [];

	@Bind
	onFeatureStart({ path }: { path: string }) {
		this.featurePath = path;
	}

	@Bind
	onScenarioStart({ tags }: { tags: string[] }) {
		this.caseId = tags.find((tag) => tag.startsWith("@C"))?.slice(2);
		this.steps = [];
	}

	@Bind
	onStepEnd({ title, status, args }: { title: string; status: string; args: unknown[] }) {
		const table = args.find((arg) => typeof (arg as any)?.asJson === "function");
		this.steps.push({ text: title, status, table: (table as any)?.asJson() });
	}

	@Bind
	async onScenarioEnd({ status, error }: { status: string; error?: Error }) {
		if (!this.caseId) return;
		await fetch("https://test-management.example.com/api/results", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				file: this.featurePath,
				caseId: this.caseId,
				status,
				comment: error?.message,
				steps: this.steps,
			}),
		});
	}
}
```

The same listener on the RC. Register it in a module listed under `events`:

```ts title="RC: support/results.events.ts"
import {
	registerTestListener,
	type EventEnvelope,
	type ScenarioCompletedEvent,
	type ScenarioStartedEvent,
	type StepCompletedEvent,
	type TestListener,
} from "@autometa/events";
import { DataTable } from "@autometa/gherkin";

class ResultsListener implements TestListener {
	#caseId?: string;
	#steps: { text: string; status?: string; table?: unknown }[] = [];

	onScenarioStarted({ event }: EventEnvelope<ScenarioStartedEvent>) {
		this.#caseId = event.pickle.tags.find((tag) => tag.startsWith("@C"))?.slice(2);
		this.#steps = [];
	}

	onStepCompleted({ event }: EventEnvelope<StepCompletedEvent>) {
		const table = event.metadata?.args?.find((arg) => arg instanceof DataTable);
		this.#steps.push({
			text: event.step.text,
			status: event.metadata?.status,
			table: table instanceof DataTable ? table.hashes() : undefined,
		});
	}

	async onScenarioCompleted({ event }: EventEnvelope<ScenarioCompletedEvent>) {
		if (!this.#caseId) return;
		try {
			await fetch("https://test-management.example.com/api/results", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					file: event.feature.uri,
					caseId: this.#caseId,
					status: event.metadata?.status,
					comment: event.metadata?.error instanceof Error ? event.metadata.error.message : undefined,
					steps: this.#steps,
				}),
			});
		} catch (error) {
			// A reporting outage must not fail the scenario.
			console.warn("could not post the result", error);
		}
	}
}

registerTestListener(new ResultsListener());
```

Notes on the port:

- `event.feature.uri` is the feature file path, available on every event that carries a feature, so there is no need to
  remember it from a feature-start handler.
- `onScenarioCompleted` is awaited inside the scenario's own test, so an async handler finishes before the worker moves
  on.
- If a step takes a table, the raw rows are also on the envelope as `table` (`string[][]`), when you do not need the
  `DataTable` helpers. The RC `DataTable` has no `asJson()`; `hashes()` is the closest equivalent.

### Current limits

These differ from what a v0 subscriber could rely on, or from what you might expect:

- **Skipped scenarios emit no events.** A scenario excluded by the tag filter, or skipped by `@skip` or skip mode, is
  registered as skipped with the host runner and never reaches a listener. If every scenario of a feature is skipped,
  the feature's started and completed events do not fire either. Anything that must record skipped work still needs a
  workaround, such as reading the feature file or a host-runner reporter.
- **There is no run-level end event.** Listeners are loaded per worker and per feature file, so there is no single
  moment at which the whole run is complete. For run-wide work (one post for the whole plan, a summary), use a
  host-runner reporter such as a Vitest or Jest reporter's run-complete hook.
- **A throwing listener fails the hook it runs in.** Events are dispatched in series and awaited. An exception from a
  handler propagates into the hook or test that emitted the event, and the listeners registered after it do not run.
  Guard network calls with `try`/`catch`, as the example above does, so a reporting outage cannot fail a green run.

## Step-grouped console output

Set `logging.groupSteps` to wrap every step in `console.group` so anything logged by a step handler is indented under
the step's keyword and text:

```ts title="autometa.config.ts"
export default defineConfig({
	default: {
		runner: "vitest",
		roots: { features: ["features"], steps: ["steps"] },
		logging: { groupSteps: true },
	},
});
```

With the checkout steps above, the console output of `Paying for a basket` is:

<Tabs groupId="group-steps" defaultValue="on" values={[{label: 'groupSteps: true', value: 'on'},{label: 'default (off)', value: 'off'}]}>

<TabItem value="on">

```text
Given a basket for "Ada"
  opening a basket for Ada
When I add 2 "flat white" at £3.50
  adding 2 x flat white
Then the basket total is £7.00
```

</TabItem>

<TabItem value="off">

```text
opening a basket for Ada
adding 2 x flat white
```

</TabItem>

</Tabs>

And of the failing scenario:

<Tabs groupId="group-steps" defaultValue="on" values={[{label: 'groupSteps: true', value: 'on'},{label: 'default (off)', value: 'off'}]}>

<TabItem value="on">

```text
Given a basket for "Ada"
  opening a basket for Ada
When I add 1 "latte" at £3.00
  adding 1 x latte
And the payment provider declines the card
  contacting the payment provider
```

</TabItem>

<TabItem value="off">

```text
opening a basket for Ada
adding 1 x latte
contacting the payment provider
```

</TabItem>

</Tabs>

How it behaves:

- The label is the step's keyword and text, with `Scenario Outline` placeholders replaced by the row's values
  (`And I apply the discount code "HALF"`). A step that logs nothing still prints its label.
- The group is opened immediately before the step handler runs and closed afterwards, including when the step fails,
  so the next scenario starts back at column 0.
- Hooks run outside the group: a `BeforeStep` hook's output is printed unindented, before the step's label.
- Skipped steps never run, so they print nothing.
- The events a listener receives are the same with and without `groupSteps`.
- The option is off by default. It can be set per environment, for example only when debugging:

```ts title="autometa.config.ts"
export default defineConfig({
	default: {
		runner: "vitest",
		roots: { features: ["features"], steps: ["steps"] },
	},
	environments: {
		// AUTOMETA_ENV=grouped pnpm vitest run
		grouped: { logging: { groupSteps: true } },
	},
	environment: (env) => env.byEnvironmentVariable("AUTOMETA_ENV"),
});
```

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

