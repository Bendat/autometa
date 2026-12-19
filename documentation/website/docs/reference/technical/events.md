---
title: "Events (test listeners)"
sidebar_label: "Events"
description: "The lifecycle events a run emits, their payloads and how to subscribe to them."
slug: /reference/technical/events
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# Events (test listeners)

Autometa can emit lifecycle events (feature/scenario/step/hook, status transitions, and errors). You can subscribe to these events to build custom reporting, debug logging, or integrations.

## Enable events

Add one or more modules to `events` in your `autometa.config.ts`. These modules are loaded for side effects (they should register listeners when imported).

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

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

A listener that throws does not fail the run. See [Listener errors](#listener-errors).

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
- `attachment`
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
| `definitionId` | started, completed | `string` | Id of the step definition that matched the step (`StepDefinition.id`). Skipped steps carry the id of the definition they would have run. |

Special cases:

- **Skipped steps.** When a step fails, or goes pending, the remaining steps of the scenario never run. Each of them
  still receives a `step.started` / `step.completed` pair with `status: "skipped"`, `durationMs: 0`, `args: []` and no
  `error`. These events are emitted after the `step.completed` of the step that caused them, so a reporter can show
  every step of every scenario. A failing Background step skips every scenario step.
- **Pending steps.** A `Pending(...)` step and the steps after it are reported as `skipped`, with no error; the
  scenario is reported as `pending`, not `failed`. The events and the Messages stream keep that word. The standalone
  runtime's console report shows the scenario as pending, with the reason, and counts it under `Pending` (the same for
  `skip(reason)` and an unmet `requires`); Vitest and Playwright show it as a skipped test.
- **Arguments that cannot be converted.** If a parameter type's `transform` throws, `step.started` is still emitted
  (with `args: []`), followed by a failed `step.completed` carrying the transform's error. The handler never runs.
- **Undefined steps.** A step with no matching definition fails at run time like any other step: `step.started`
  (`args: []`), then a failed `step.completed` whose error is a `DiagnosticError` with code `AM2101` and a message that starts with `AM2101: No step definition matched` (a step defined on a node the feature cannot see fails with `AM2103`).

### Hook events

`hook.started` and `hook.completed` (`HookEvent`) carry the hook (`event.hook.kind`, `event.hook.name`,
`event.hook.source`) and the feature, rule, scenario, pickle and step it ran for, where there are any. Their `metadata`
(`HookEventMetadata`):

| Key | Event | Type | Description |
| --- | --- | --- | --- |
| `hookId` | started, completed | `string` | Id of the hook definition (`HookDefinition.id`). The same hook has the same id in every scenario. |
| `status` | completed | `"passed" \| "failed"` | Outcome of the hook. |
| `durationMs` | completed | `number` | Time spent in the hook handler in milliseconds. |
| `error` | completed | `unknown` | The thrown error. Only present when `status` is `"failed"`. |

A failing hook also raises an `error` event with `phase: "hook"`, as before; `hook.completed` now says so itself.

### Attachment events

`attachment` (`AttachmentEvent`) is emitted when a step or hook calls `attach`. It carries the data and where it was
made:

| Field | Type | Description |
| --- | --- | --- |
| `body` | `string` | The attached data. Text as is; binary data as base64. |
| `encoding` | `"identity" \| "base64"` | How `body` is encoded. |
| `mediaType` | `string` | What the data is, for example `text/plain`, `image/png` or `application/json`. Types that start with `application/vnd.autometa.` are Autometa's own records. |
| `name`, `fileName` | `string` | Optional display name and file name. |
| `step`, `hook`, `pickle` | | The step or hook that was running, and the scenario's pickle. A scenario-level attachment has neither `step` nor `hook`. |

```ts title="src/steps/orders.steps.ts"
import { attach } from "@autometa/autometa/executor";

When("the order is placed", async () => {
  const response = await placeOrder();
  // Recorded on this step, in the order it happened.
  await attach(JSON.stringify(response), "application/json", { name: "order response" });
});
```

```ts title="src/support/attachments.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onAttachment({ event, currentScope }) {
    // currentScope is "step", "hook" or "scenario"
    console.log(`${event.name ?? event.mediaType} attached in ${currentScope}`);
  },
});
```

**Log entries are attachments.** What a step writes with `log(...)` (and, in the standalone runtime, what it writes to the console) is an `attachment` event whose `mediaType` is Cucumber's log type, `text/x.cucumber.log+plain`, with the level and the source as parameters when they are not `info` and `log`: `text/x.cucumber.log+plain;level=warn`, `...;source=console`, `...;level=error;source=console`. The body is the text. Read them with `readLogEntry` from `@autometa/events`, which answers `{ level, source, text }`, or `undefined` for any other attachment:

```ts title="src/support/logs.events.ts"
import { readLogEntry, registerTestListener } from "@autometa/events";

registerTestListener({
  onAttachment({ event }) {
    const entry = readLogEntry({ mediaType: event.mediaType, body: event.body });
    if (entry?.level === "error") {
      console.error(`[${entry.source}] ${entry.text}`);
    }
  },
});
```

`LOG_MEDIA_TYPE` and `logMediaType({ level, source })` are the other two helpers: nothing else builds or parses the string. A listener hears a step's entries before the step's `step.completed`, including the console's (a console call returns at once, and the step waits for its entry to be delivered). See [Messages: log entries](./messages.md#log-entries) for how Cucumber's own readers show them.

`attach` records nothing outside a step or hook, or when events are off. Await it, so every listener has seen the
attachment before the step goes on. In a suite tree, a step's `attach` is the world's, `attach(name, data, options?)`, which calls this function (see [Media types](../api/suite-tree-api.md#media-types)).

### Scenario events

`scenario.completed`, `example.completed` and `status.changed` carry:

| Key | Type | Description |
| --- | --- | --- |
| `status` | `"passed" \| "failed" \| "skipped" \| "pending" \| "inconclusive" \| "judge-error" \| "budget-exceeded"` | Final status of the scenario. The last three say "no verdict" and each fails the run: see [Statuses and outcomes](./statuses.md). |
| `durationMs` | `number` | Wall-clock duration of the scenario, hooks included. |
| `error` | `unknown` | The error that failed the scenario, or that ended it with no verdict. Only present then. |
| `reason` | `"tag-filter" \| "skip-tag" \| "skip-mode" \| "no-steps"` | Why the scenario did not run. Only present on a scenario Autometa skipped without running it. See [Skipped scenarios](#skipped-scenarios). |
| `result` | `unknown` | The raw execution result. Kept for backwards compatibility. |
| `attempt` | `number` | Zero-based number of this attempt, within its repetition, when the scenario is retried or repeated ([`test.retries`](./configuration.md), `test.repeat`). Absent when neither is on: read an absent `attempt` as `0`. It starts at `0` again in each repetition. |
| `repeat` | `{ index, of }` | Which repetition this is, when the scenario is repeated ([`test.repeat`](./configuration.md) above `1`): `index` is zero-based and `of` is how many there are. Absent when the scenario is run once. |
| `willBeRetried` | `boolean` | On `scenario.completed` and `example.completed`: the attempt failed and another attempt of the same repetition follows it. Absent when nothing is retried: read it as `false`. |
| `outcome` | `{ status, attempts, ... }` | What the run concludes about the scenario. Only on `scenario.completed` and `example.completed`, never on `status.changed`. See [An attempt, and the scenario's outcome](./statuses.md#an-attempt-and-the-scenarios-outcome). |

`status` is how one attempt ended. `outcome` is what the run concludes about the scenario: with one attempt it has the same `status`, `attempts: 1` (`0` for a scenario that was skipped without running), and nothing else. With [retries](../../how-to/running/flaky-scenarios.md) it is on the last attempt's event only: the status of the last attempt, how many attempts there were, and `flaky: true` when it passed after an earlier attempt failed. `@autometa/events` exports `outcomeFailsRun(outcome)` and `statusFailsRun(status)` to ask whether a result fails the run.

A scenario that is retried reports **every attempt**: a `scenario.started` and a `scenario.completed` for each (and an `example.started` and `example.completed` for a row of an outline), with a world, `Before` hooks and `After` hooks of its own, so a listener that counts scenarios by `scenario.completed` counts a retried one more than once. Read `outcome`, which is on the last one only, for one result for each scenario. A scenario that is [repeated](../../how-to/running/repeat-runs.md) reports every attempt of every repetition the same way, and each of those events says which repetition it belongs to in `repeat` (a `scenario.started` has a `metadata` with `attempt` and `repeat` and nothing else, when the scenario is retried or repeated). `outcome` is still on the scenario's last event only, and its `repeat` has the counts. A `switch` over `status` that lists every member stops compiling when a status is added: the union grew once for 1.0, so match on `status !== "passed"` when you only need to know a scenario was not green.

Each row of a `Scenario Outline` is reported as its own scenario. Its `scenario.completed` is followed by an
`example.completed` with the same `status` and `durationMs`.

### One result per scenario: `createScenarioViews`

The events of a scenario are many: a start, a step or hook event each, attachments, a completion. A listener that wants **one result for each scenario** does not have to track them. `createScenarioViews` from `@autometa/messages/view` is a listener that does, and calls you with a plain-data **scenario view** when the scenario's last `scenario.completed` (or `example.completed`) arrives:

```ts
import { registerTestListener } from "@autometa/events";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { redact } from "@autometa/autometa/env";
import { createScenarioViews } from "@autometa/messages/view";

registerTestListener(
  createScenarioViews({
    root: process.cwd(), // files in the view are relative to it
    isFrameworkFile: isFrameworkStackFile, // which stack frames are not yours
    redact, // masks the secrets the run knows
    onScenario(view) {
      const failed = view.attempts.flatMap((attempt) => attempt.items).filter((item) => item.status === "failed");
      for (const item of failed) {
        console.log(`${view.feature.name} > ${view.name}: ${item.keyword}${item.text}`);
        console.log(`  ${item.error?.name}: ${item.error?.message.split("\n")[0]} (${item.error?.location?.file}:${item.error?.location?.line})`);
      }
    },
  })
);
```

A view has the scenario's place (feature, rule, outline and the example's row), its tags, and its **attempts**: for each, every step and hook in the order they ran, with status, duration, the line in the feature, the error (its own name, its whole message, the first frame that is yours, every frame flagged as yours or not), the log entries and the attachments (their size, never their body). A step that did not run is listed as `skipped`. Different scenarios that run at the same time are kept apart by their pickle id; the same scenario running twice at the same time is not supported yet (the two runs would share one view). Every string is masked by the redactor, so a view can be printed as it is. [Terminal output](./terminal-output.md) shows what the terminal renderer draws from one.

## Skipped scenarios

A scenario that will not run is still reported. Each one emits `scenario.started`, a `status.changed` and
`scenario.completed` (an outline row also emits `example.started` before and `example.completed` after), with
`metadata.status: "skipped"`, a `metadata.reason` and `durationMs: 0`. No step or hook events are emitted, because
nothing ran.

| `reason` | The scenario did not run because |
| --- | --- |
| `"tag-filter"` | The tag filter (`test.tagFilter`, `--tags`, `AUTOMETA_TAGS`) excluded it. |
| `"skip-tag"` | The tag filter excluded it and it carries an `@skip` tag, for example with `not @skip`. Autometa gives `@skip` no meaning of its own: a `@skip` scenario that the tag filter does not exclude runs. |
| `"skip-mode"` | It is in skip mode, or inside a Feature, Rule or Scenario Outline in skip mode (`Feature.skip`, `Scenario.skip` and so on). |
| `"no-steps"` | It has no steps of its own, so it checks nothing. See [A scenario with no steps](#a-scenario-with-no-steps). |

The list of reasons can grow in a later version. Treat a `reason` you do not know as a reason (show it, count the scenario as skipped), not as an error.

When a scenario is excluded by the tag filter and is also in skip mode, the reason is the tag filter's. The order is: the tag
filter, then `no-steps`, then a scenario that is pending in the plan, then skip mode. A scenario that
ran and finished `"skipped"` or `"pending"` (a `Pending(...)` step) has no `reason`.

Take this feature and a tag filter of `not @wip and not @skip`:

```gherkin title="features/orders.feature"
Feature: Orders

  Scenario: Place an order
    Given a basket with 2 items
    Then the order is accepted

  @wip
  Scenario: Split payment
    Given a basket with 2 items

  @skip
  Scenario: Gift wrapping
    Given a basket with 2 items

  Scenario: Cancel an order
    Given a placed order
    Then the order is cancelled
```

A listener sees the skipped scenarios in file order, between the ones that ran:

```text
feature.started    Orders
scenario.started   Place an order
scenario.completed Place an order    passed
scenario.started   Split payment
scenario.completed Split payment     skipped  tag-filter
scenario.started   Gift wrapping
scenario.completed Gift wrapping     skipped  skip-tag
scenario.started   Cancel an order
scenario.completed Cancel an order   passed
feature.completed  Orders
```

A listener that posts the skipped cases to a test-management API, without reading the feature file again:

```ts title="support/skipped-results.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener(
  {
    async onScenarioCompleted({ event }) {
      const { status, reason } = event.metadata ?? {};
      const caseId = event.pickle.tags.find((tag) => tag.startsWith("@C"))?.slice(2);
      if (!caseId) return;
      await fetch("https://test-management.example.com/api/results", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          file: event.feature.uri,
          caseId,
          status, // "passed", "failed", "skipped" or "pending"
          comment: status === "skipped" ? `Not run: ${reason ?? "skipped"}` : undefined,
        }),
      });
    },
  },
  { name: "test-management" }
);
```

### A scenario with no steps

A scenario, or a row of a Scenario Outline, that has no steps of its own checks nothing. A pass would say it was checked, and a failure would punish
a draft, so Autometa skips it with the reason `no-steps`, before it starts, on every host. It is reported like any
other skipped scenario above, and in addition:

- none of its `Before` or `After` hooks run, and none of its fixtures are built;
- the Background is not added to it, so none of the Background's steps run for it, and its Cucumber pickle has no steps
  (as in Gherkin's own compiler);
- the tag filter still comes first: an empty scenario the filter excludes is reported with the filter's reason;
- it is never focused, so `Scenario.only` on an empty scenario focuses nothing;
- the exit code is not changed by it, and a dry run reports it the same way.

```gherkin title="features/drafts.feature"
Feature: Refunds

  Background:
    Given a signed-in customer

  Scenario: Refund a paid order
    Given a paid order
    When the customer asks for a refund
    Then the refund is accepted

  Scenario: Refund after the return window
```

A listener sees:

```text
feature.started    Refunds
scenario.started   Refund a paid order
scenario.completed Refund a paid order           passed
scenario.started   Refund after the return window
scenario.completed Refund after the return window skipped  no-steps
feature.completed  Refunds
```

The Background and the hooks ran once, for the first scenario. A Rule that holds no scenario, and a Scenario Outline with no
Examples rows, are not declared to the host at all, so Vitest and Jest no longer fail the file for them (`BeforeRule`
and `AfterRule` do not run for such a Rule), and nothing is emitted for them. A feature file with no scenarios is
left to the host: Vitest and Jest fail a test file that has no tests, and Playwright and the standalone runtime run
nothing.

How it is delivered:

- **Skipped scenarios are reported by a scenario that runs.** The host runner (Vitest, Jest, Playwright) registers a
  skipped scenario as a skipped test and never runs it, so there is no moment of its own to emit from. The nearest
  scenario that does run, before it in the same Rule or Scenario Outline when there is one, reports it right after its
  own events. A skipped scenario with nothing before it is reported by the first scenario that runs, just before that
  scenario's own events. The events therefore come out in the order the host runs the tests, inside the feature's
  `feature.started` and `feature.completed`, and every skipped scenario is reported once, even when Playwright spreads
  a feature's tests over several workers. Each skipped scenario is awaited as part of the test that reports it, like
  any other listener work.
- **Focus (`.only`) is taken into account.** When a scenario or suite of the feature is focused, the host skips every
  scenario that is not, so only focused scenarios report their skipped neighbours. Scenarios the host skips because of
  focus are not reported: they are not skipped for one of the reasons above. Focus in another feature file is
  not known to a feature, except in the standalone runtime: it registers every feature before it runs any, so when
  anything is focused it reports a feature that has no focused scenario as a feature where nothing runs (below),
  just before the run starts. On Vitest and Jest focus applies within one file, and Playwright's focus across files
  is not visible to a feature, so a skipped scenario in a feature that Playwright's `.only` skips entirely is not
  reported.
- **A focused suite whose scenarios are all excluded still counts as focus, where the host says so.** Vitest,
  Playwright and the standalone runtime focus on the suite itself: a `Rule.only` (or a focused Feature or Scenario
  Outline) whose scenarios are all excluded by the tag filter or in skip mode still makes the host skip every scenario
  outside it, and since nothing runs no hook runs either. Autometa then reports the feature as one where nothing runs
  (below): `feature.started`, the excluded scenarios and `feature.completed`, while the file is collected. Jest does
  not focus on a `describe.only` of skipped tests, so there the scenarios outside it run, and one of them reports the
  excluded ones as usual. A runtime states which it is with the optional `ExecutorRuntime.focusRequiresRunnableTest`
  (`true` for Jest, absent for the others).
- **A feature where nothing runs is reported when it is collected.** When every scenario of a feature is skipped,
  no host runner runs the feature's own hooks, so `feature.started`, every skipped scenario and `feature.completed`
  are emitted while the feature file is loaded. Vitest and Jest load each file once, in the process that runs it.
  Playwright loads files in its runner process and again in each worker, so Autometa reports such a feature from the
  runner process only. The standalone runtime (`autometa run --standalone`) reports these features one at a time,
  in the order the features were registered, and waits for each before it starts the run, so their events come out in a
  defined order; Vitest, Jest and Playwright do not wait, so keep listener work for these features short (a file write, a
  queued post), or report from a run that has at least one scenario to run. A command that only lists tests, such as
  `playwright test --list`, still loads the files, so it can report these features too.
- **A strict listener keeps failing a test that is retried.** A skipped scenario counts as reported only once every
  listener has handled it. If a strict listener throws while the test that reports it runs, that test fails, and when
  the host retries the test the scenario is reported again, so the failure repeats on every attempt instead of
  passing on the retry.
- **A strict listener cannot fail a feature that has nothing to fail.** If a [`strict`](#listener-errors) listener
  throws while such a feature is reported, there is no test to fail, so Autometa emits a warning with the code
  [`AM3102`](./error-codes.md#am3102) instead. In the standalone runtime, if reporting such a feature fails outright,
  the run continues and the warning code is [`AM3103`](./error-codes.md#am3103); its message names the feature and
  its file, in the same way as [`AM3101`](./error-codes.md#am3101) names a listener and the event.
- **What is not reported:** `rule.*` and `scenarioOutline.*` events for a Rule or Scenario Outline none of whose
  scenarios run (a skipped scenario inside still carries its `rule` and `event.pickle`), hooks, steps, and a scenario
  that is pending in the plan before it starts (it keeps the host runner's own `todo` reporting). A dry run
  (`--dry-run`) emits no events at all.
- The host runner's own reporting does not change: the same tests are counted as skipped.

### Worked example: a step reporter

A listener that turns step and scenario events into JSON lines, the way a test-management or dashboard reporter
would:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["./features"], steps: ["./src/suite.ts"] },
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

// Read the variable when a record is written, not when the file loads: an events file only registers.
const write = (record: object) =>
  appendFileSync(process.env.STEP_REPORT_FILE ?? "step-report.jsonl", `${JSON.stringify(record)}\n`);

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

```ts title="src/suite.ts"
import { defineParameterType, defineSuite, slot } from "@autometa/autometa";

interface Price {
  readonly amount: number;
  readonly currency: "GBP";
}

interface BasketLine {
  item: string;
  quantity: number;
  unitPrice: Price;
}

const price = defineParameterType({
  name: "price",
  regexp: /£\S+/,
  transformer: (value: string): Price => {
    const amount = Number(value.slice(1));
    if (!Number.isFinite(amount)) {
      throw new Error(`"${value}" is not a price`);
    }
    return { amount, currency: "GBP" };
  },
});

export const root = defineSuite({
  parameterTypes: [price],
  state: { lines: slot<BasketLine[]>() },
});
export const { Given, When, Then } = root;

Given("a basket for {string}", (customer: string, { state }) => {
  console.log(`opening a basket for ${customer}`);
  state.lines = [];
});

When("I add {int} {string} at {price}", (quantity: number, item: string, unitPrice: Price, { state }) => {
  console.log(`adding ${quantity} x ${item}`);
  state.lines.push({ item, quantity, unitPrice });
});

When("the payment provider declines the card", () => {
  console.log("contacting the payment provider");
  throw new Error("Card declined by the payment provider");
});

Then("the basket total is {price}", (expected: Price, { state }) => {
  const total = state.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice.amount, 0);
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
{"kind":"scenario.completed","scenario":"A failing step skips the rest of the scenario","status":"failed","durationMs":3.1,"error":{"name":"GherkinStepError","message":"Card declined by the payment provider"}}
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
`@autometa/bind-decorator` is gone in 1.0; see [Binding `this`](../../migrating/from-autometa-v0.md#binding-this).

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
| Skipped scenarios: re-read the feature file, post `Skip` | `onScenarioCompleted` with `event.metadata.status === "skipped"` and `event.metadata.reason` (see [Skipped scenarios](#skipped-scenarios)) |
| Skipped features: a host-runner reporter at the end of the run | `onFeatureStarted` and `onFeatureCompleted` fire for a feature where every scenario is skipped |
| `try`/`catch` around every handler body | Not needed: a throwing listener is isolated (see [Listener errors](#listener-errors)) |
| `args` | `event.metadata.args`: the resolved arguments, so a `DataTable` instance is there when the step takes one |
| `table.asJson()` | The `DataTable` instance from `event.metadata.args` (`table.hashes()` gives one object per row keyed by the header; `table.raw()` the grid), or the raw rows (`string[][]`) as `envelope.table`. The RC `DataTable` has no `asJson()` |

### Before and after: posting results to a test-management API

A v0 subscriber that remembers the feature path, collects step results and posts one result per scenario:

```ts title="v0: __subscribers__/results.subscribe.ts"
import { Bind } from "@autometa/bind-decorator";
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
import { DataTable } from "@autometa/autometa/gherkin";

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
    // If the API is down, this throws. The listener is isolated, so the scenario still passes and
    // the run gets one AM3101 warning.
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
  }
}

registerTestListener(new ResultsListener());
```

Notes on the port:

- A scenario the tag filter excludes reaches `onScenarioCompleted` too, with `status: "skipped"` and a `reason`, so
  the same listener can post the skipped cases. There is no need to re-read the feature file.
- `event.feature.uri` is the feature file path, available on every event that carries a feature, so there is no need to
  remember it from a feature-start handler.
- `onScenarioCompleted` is awaited inside the scenario's own test, so an async handler finishes before the worker moves
  on.
- If a step takes a table, the raw rows are also on the envelope as `table` (`string[][]`), when you do not need the
  `DataTable` helpers. The RC `DataTable` has no `asJson()`; `hashes()` is the closest equivalent.

### Current limits

These differ from what a v0 subscriber could rely on, or from what you might expect:

- **There is no run-level end event.** Listeners are loaded per worker and per feature file, so there is no single
  moment at which the whole run is complete. For run-wide work (one post for the whole plan, a summary), use a
  host-runner reporter such as a Vitest or Jest reporter's run-complete hook.
- **A feature where nothing runs is reported while it is collected**, not from a hook, so on Vitest, Jest and
  Playwright the host does not wait for an async listener to finish. See [Skipped scenarios](#skipped-scenarios).

## Listener errors

A listener that throws, or returns a promise that rejects, does not fail the hook or test that emitted the event. The
dispatcher catches the error and goes on with the other listeners, in the order they were registered. Reporting must not
turn a green run red when the dashboard it posts to is down.

For each failure Autometa:

- emits a `process` warning with the code [`AM3101`](./error-codes.md#am3101), **once per listener**. It names the listener, the
  event type, the feature and scenario involved, and the error message. Later failures of the same listener are not
  warned about again.
- publishes an `error` event (`phase: "runner"`, `metadata.source: "listener"`, with the listener's name and the failed
  event type in `metadata`), so an `onError` listener sees it. A listener that fails while handling an `error` event is
  only warned about, so a broken `onError` listener cannot loop.

```text
(node:4127) [AM3101] Warning: Listener TestRailListener threw while handling
"scenario.completed" in scenario "Place an order" of feature "Orders" (features/orders.feature):
401 Unauthorized. The error was isolated and the run continues; further errors from this listener
are not warned about again. Register it with { strict: true } to fail the run instead.
```

The name is the listener's constructor name (`anonymous listener` for a plain object). Pass `name` to choose it:

```ts
registerTestListener(new TestRailListener(), { name: "testrail" });
```

### Strict listeners

A listener that asserts something about the run should fail it. Register it with `strict: true`: its errors propagate
into the hook or test that emitted the event, as before, and the listeners registered after it do not run for that
event. Other listeners stay isolated.

```ts title="support/duration-budget.events.ts"
import { registerTestListener } from "@autometa/events";

const budgetMs = 5_000;

registerTestListener(
  {
    onScenarioCompleted({ event }) {
      const durationMs = event.metadata?.durationMs ?? 0;
      if (durationMs > budgetMs) {
        throw new Error(`"${event.scenario.name}" took ${Math.round(durationMs)} ms, over the ${budgetMs} ms budget`);
      }
    },
  },
  { strict: true }
);
```

A strict listener's failure is the harness failing, not the scenario, so the run treats it so: the dispatcher marks the error where it rethrows it (it is your own error object, with a non-enumerable property under `Symbol.for("@autometa/events/strict-listener-failure")`), and `isStrictListenerFailure(error)` from `@autometa/events` tells it from any other error, also when a step's error wraps it as its `cause`. A scenario whose attempt ends with one is not retried, and a [quarantine](./quarantine.md) entry does not hold it: the host's test fails with the listener's error. A listener that throws something that is not an object (`throw "text"`), or a frozen error, cannot carry the mark: the dispatcher throws an `Error` with that text as its message and the original as its `cause`, marked.

### Raw dispatcher subscribers

`dispatcher.subscribe(type, subscriber)` isolates a throwing subscriber in the same way, and takes the same options as a
third argument: `{ strict: true }` to propagate errors, `{ name }` for the warning (it defaults to the function's name).
Several subscriptions can share one warning with `owner`, which is how `registerTestListener` groups a listener's
handlers.

```ts
import { getEventDispatcher } from "@autometa/events";

getEventDispatcher().subscribe("feature.completed", flushMetrics, { name: "metrics" });
```

## Step-grouped console output

Set `logging.groupSteps` to wrap every step in `console.group` so anything logged by a step handler is indented under
the step's keyword and text. (The standalone runtime captures the console by default, `test.console`, and prints a step's output under that step itself, so it ignores this setting then; it applies under Vitest, Jest and Playwright, and under `test: { console: "inherit" }`.)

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

