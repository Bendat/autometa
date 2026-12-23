# Events + DI + Tags example

This example shows how to:

- provide a DI container to `@autometa/events` so listeners can resolve dependencies via the event envelope
- attach tags when emitting events
- use tags inside listeners (for filtering/routing)
- build an event-based step reporter on a real runner, using the typed step and scenario payloads, skipped-step events and `logging.groupSteps` (see [Step reporting](#step-reporting))
- write steps as a suite tree (`defineSuite`), with state slots, a `{price}` parameter type and a `skip(...)` step (see [Steps as a suite tree](#steps-as-a-suite-tree))

## Try it

From the repo root:

- `pnpm --filter @autometa/examples-events-di-tags install` (if needed)
- `pnpm --filter @autometa/examples-events-di-tags run demo`

You should see log lines produced by the listener.

## Step reporting

`reporting/` is a small vitest project, laid out the way a user project would be:

```
reporting/
  autometa.config.ts                    # the suite files, events + logging.groupSteps (via the "grouped" environment)
  vitest.config.ts                      # the autometa() vitest plugin
  features/                             # checkout, failures, background-failure, skipped, parked
  steps/suite.ts                        # the root: the {price} parameter type and the scenario state
  steps/checkout.steps.ts               # steps, a slow BeforeStep hook
  support/step-reporter.events.ts       # the reporter: typed listener -> JSON lines
  support/results.events.ts             # the listener of the docs' "Listen to events" page
  support/event-payload-types.test-d.ts # compile-time checks of the payload types
integration/                            # runs reporting/ through vitest and asserts on the results
```

Run it yourself (the failure features fail on purpose):

```sh
pnpm turbo run build --filter='@autometa/examples-events-di-tags^...'   # build the packages it uses
cd examples/events-di-tags
STEP_REPORT_FILE=report.jsonl pnpm run features                        # events -> report.jsonl
AUTOMETA_ENV=grouped pnpm run features features/checkout.feature    # grouped console output
pnpm run test:integration                                              # the playbook below
```

## Steps as a suite tree

The steps are written on a suite tree: `steps/suite.ts` declares the root with `defineSuite`, and `steps/checkout.steps.ts` imports `Given`, `When`, `Then` and `BeforeStep` from it. The config lists both files under `roots.steps`. This replaces the builder (`CucumberRunner.builder()...steps()`), which the tree does not have.

```ts title="steps/suite.ts"
import { defineParameterType, defineSuite, slot } from "@autometa/autometa";

const price = defineParameterType({
  name: "price",
  regexp: /(£\S+)/,
  transformer: (raw: string): Price => ({ amount: Number(raw.slice(1)), currency: "GBP" }),
});

export const root = defineSuite({
  parameterTypes: [price],
  state: { customer: slot<string>(), lines: slot<BasketLine[]>(), discount: slot<number>() },
});

export const { Given, When, Then, BeforeStep } = root;
```

```ts title="steps/checkout.steps.ts"
import { Then, When } from "./suite";

When("I redeem my loyalty points", ({ skip }) => skip("loyalty points are not supported yet"));

Then("the basket total is {price}", (expected: Price, { state }) => {
  // state.lines and state.discount are the scenario's own slots
});
```

The scenario's state is a slot per value: a slot is empty at the start of every scenario, and a read of an empty slot fails, so the Background (`Given a basket for ...`) sets each one. A `{price}` that the transformer rejects fails its step before the handler runs, as before.

## Adopting it

Register a listener module in your config. Handlers are typed, so `event.metadata` needs no casts:

```ts title="autometa.config.ts"
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["./features"], steps: ["./steps/suite.ts", "./steps/checkout.steps.ts"] },
    events: ["./support/step-reporter.events.ts"],
    logging: { groupSteps: true }, // optional: nest step console output under the step
  },
});
```

```ts title="support/step-reporter.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onStepCompleted({ event }) {
    const { index, status, durationMs, args, error } = event.metadata ?? {};
    // status: "passed" | "failed" | "skipped"; error only when failed
  },
  onScenarioCompleted({ event }) {
    const { status, durationMs, error } = event.metadata ?? {};
    // status: "passed" | "failed" | "skipped" | "pending"
  },
});
```

### What this demonstrates

Each row is backed by a test in `integration/` that runs `reporting/` through the real vitest runner and fails if the behaviour regresses.

| Scenario (feature file) | Behaviour | Test |
| --- | --- | --- |
| Paying for a basket (`checkout.feature`) | One `step.started` / `step.completed` pair per step, in order, Background step first (`index` 0). `keyword`, `text` and `args` as the handler received them, including the transformed `{price}` value. `args` already on `step.started`. | `step-payloads` › step events for a passing scenario |
| Paying for a basket | `durationMs` times the step handler only: the 40 ms step reports at least 35 ms and under the 300 ms a `BeforeStep` hook sleeps. `scenario.completed` `durationMs` includes hooks. No `error` on passed steps. | `step-payloads` › times the step handler only |
| Applying discount code HALF / NONE (`checkout.feature`, Rule + Scenario Outline) | Each Examples row is its own scenario, under the rule, with args from its row. `example.completed` follows `scenario.completed` with the same `status` and `durationMs`. | `step-payloads` › inside a Rule and a Scenario Outline |
| A failing step skips the rest of the scenario (`failures.feature`) | The failed step's `step.completed` carries `status: "failed"` and the thrown `error`. Each remaining step then gets a `step.started` / `step.completed` pair with `status: "skipped"`, `durationMs: 0`, `args: []` and no error, emitted after the failure. `scenario.completed` is `failed` with the error. | `step-payloads` › skipped steps after a failing step |
| Scenario steps are skipped when the Background fails (`background-failure.feature`) | A failing Background step skips every scenario step. | `step-payloads` › skips every scenario step when a Background step fails |
| A pending step marks the scenario pending and skips the rest (`failures.feature`) | The `skip(...)` step and the steps after it are `skipped`, with no error. `scenario.completed` is `pending`, not `failed`. | `step-payloads` › pending steps |
| An argument that cannot be converted fails the step before its handler runs (`failures.feature`) | `step.started` is still emitted, with `args: []`. Then a failed `step.completed` carries the parameter-type error, and the next step is skipped. | `step-payloads` › a step whose arguments cannot be converted |
| An undefined step fails like any other step (`failures.feature`) | A step with no matching definition fails at run time. It gets `step.started` (`args: []`) and a failed `step.completed` whose error starts with `AM2101: No step definition matched`. The steps after it are skipped. | `step-payloads` › an undefined step |
| Excluded by the tag filter, Marked with the skip tag, Brewing Cold Brew, Excluded inside a rule (`skipped.feature`, `test.tagFilter: "not @wip"`, `test.skipTag` at its default `@skip`) | Each scenario the filter leaves out or `@skip` skips still emits `scenario.started` and `scenario.completed` with `status: "skipped"`, a `reason` (`tag-filter`, or `skip-tag`) and `durationMs: 0`, in file order between the scenarios that ran, and no step events. An Examples row also gets `example.completed`. Vitest still counts them as skipped. | `skipped-scenarios` › a feature that mixes scenarios that run with skipped ones |
| Parked one, Parked two (`parked.feature`, every scenario excluded) | Vitest never runs the feature's hooks, yet `feature.started`, each skipped scenario and `feature.completed` are reported. | `skipped-scenarios` › a feature where every scenario is skipped |
| All scenarios | Every step of every scenario is reported, including steps that never ran. Starts and completions pair up by index. Skipped steps appear only in scenarios that failed or went pending. | `step-payloads` › invariants across every scenario |
| `AUTOMETA_ENV=grouped` (`logging.groupSteps: true`) | Each step prints a `<Keyword> <text>` label and its console output is indented under it. Outline labels use the row's values. Hook output stays unindented. The group is closed when a step fails. Reporter events are unchanged. | `group-steps` › logging.groupSteps: true |
| Default config | Console output is printed as-is: no step labels, no indentation. | `group-steps` › logging.groupSteps unset |
| Types (`support/event-payload-types.test-d.ts`) | `registerTestListener` handlers receive `StepCompletedEvent` / `ScenarioCompletedEvent`. The metadata fields have the documented types. `StepEvent` narrows on `type`. A step status of `"pending"`, a string `durationMs` or a string `args` do not compile. Custom keys still do. | `pnpm run type-check` |
