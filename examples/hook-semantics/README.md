# Hook semantics example

A small, self-contained fixture that shows how Autometa hooks behave around
tags, failures and timeouts, and an integration test that runs it through the
real Vitest and Jest runners and fails if that behaviour changes.

It needs no API or network access.

It is written as a [suite tree](../../documentation/website/docs/getting-started/suite-tree.md):
one root in `src/suite.ts`, and the step and hook files add to it. Every
feature in `features/` runs on that root.

## The suite tree

```ts
// src/suite.ts
import { defineSuite, slot } from "@autometa/core";

export const root = defineSuite({
  state: {
    setupHooks: slot<string[]>(),
    traceCount: slot<number>(),
  },
});

export const {
  Given, When, Then, Before, After, BeforeStep, AfterStep, BeforeFeature, AfterFeature, BeforeRule, AfterRule,
} = root;

Before({ name: "always", order: 1 }, ({ state, scenario }) => {
  state.setupHooks = ["always"];
  state.traceCount = 0;
});
```

The step and hook files import from it:

```ts
// src/after-hooks.steps.ts
import { After, Then } from "./suite";

After({ name: "release resource", tags: "@after-hooks", order: 1 }, ({ scenario }) => {
  record(scenario.name, "release resource");
});

Then("this step fails and its AfterStep hook fails too", ({ scenario }) => {
  record(scenario.name, "step: this step fails and its AfterStep hook fails too");
  throw new Error("handler failed: order 42 not found");
});
```

`autometa.config.ts` lists the root and the step files:

```ts
roots: {
  features: ["./features"],
  steps: ["./src/suite.ts", "./src/*.steps.ts"],
},
```

What the builder version of this example had, and what the tree has instead:

| Builder | Suite tree |
| --- | --- |
| `CucumberRunner.builder().withWorld(...)`, `runner.steps()` | `defineSuite({ state })` in `src/suite.ts` |
| `world.scenario` | `scenario.name` in a hook or a step |
| `world.setupHooks`, `world.traceCount` | `state` slots, set by the first `Before` hook |
| `BeforeScenario`, `AfterScenario` | `Before`, `After` |
| `.tags(...)`, `.order(n)`, `{ tags, order }` | `{ name, tags, order, timeout }` as the first argument of the hook |
| `BeforeRule`, `AfterRule` | the same names, with `rule.name` and `rule.tags` on the world |
| a hook's `timeout` | `timeout: "100ms"`: milliseconds or a duration string (`"5s"` for the builder's `{ duration: 5, unit: "s" }`) |
| `world.runtime.currentStep` (feature, example row, step) | `feature.name`, `scenario.example` (`{ index, values }`), `step.keyword`, `step.text`, `step.line` |
| `metadata.result`, `metadata.step.status` | `scenario.status` / `scenario.error` in `After`, `step.status` / `step.error` in `AfterStep` |
| a step with a trailing options object | options between the expression and the handler: `When("...", { timeout: "200ms" }, handler)` |

## What this demonstrates

| Behaviour | Feature / scenario | Hooks and steps |
| --- | --- | --- |
| Untagged hooks run for every scenario | every scenario (the `always` hook) | `src/suite.ts` |
| A tagged hook runs only when the scenario's effective tags match | `hook-tags.feature`: "An untagged scenario only gets the untagged hooks", "A scenario tag selects the hooks that ask for it" | `src/hook-tags.steps.ts` |
| Tag entries are Cucumber tag expressions (`@seed and not @readonly`) | `hook-tags.feature`: "A tag expression can exclude a scenario" | `seed-writable` |
| Several tag entries are OR-ed | `hook-tags.feature`: "Several tag entries mean any one of them" | `staff` |
| Example tags count as scenario tags | `hook-tags.feature`: "Example tags select hooks per example row" | `eu-only` |
| Rule tags are inherited by the rule's scenarios | `hook-tags.feature`: rule "Rule tags are inherited by the scenarios in the rule" | `billing` |
| Step hooks are filtered with the scenario's tags | `hook-tags.feature`: "Step hooks are filtered by the same tags", "Step hooks do not run for scenarios without their tag" | `trace` |
| Feature hooks are filtered with the Gherkin tags of the feature | `hook-tags.feature` (checked from the journal) | `feature: hook-tags`, `feature: never` |
| Rule hooks run once per `Rule:`, never for a scenario outside one, and are filtered with the rule's tags and its feature's | `hook-tags.feature` (checked from the journal, under `rule.name`) | `rule: always`, `rule: billing`, `rule: never`, `rule: tags` |
| A step hook is told its step: keyword as written, text and line | `hook-tags.feature`: "Step hooks are filtered by the same tags" | `trace` |
| A hook of a scenario outline row reads `scenario.example`: its index in its own `Examples` table and its cells | `hook-tags.feature`: "Example tags select hooks per example row" | `example row` |
| After hooks run from the highest `order` to the lowest | `after-hooks.feature`: "Teardown runs from the highest order to the lowest" | `src/after-hooks.steps.ts` |
| A failing After hook does not stop the After hooks after it; one failure is reported as thrown | `after-hooks.feature`: "A failing After hook does not stop the hooks after it" | `flaky cleanup` |
| Several After hook failures are combined into one error | `after-hooks.feature`: "Several failing After hooks are reported together" | `upload report`, `flaky cleanup`, `src/hook-errors.events.ts` |
| Before hooks stay fail-fast, but After hooks still run | `after-hooks.feature`: "A failing Before hook stops the scenario but not its teardown" | `broken setup`, `late setup` |
| Every AfterStep hook runs when one fails | `after-hooks.feature`: "Every AfterStep hook runs when one of them fails" | `flaky step cleanup`, `step audit` |
| Every AfterFeature hook runs when one fails | `scope-teardown.feature` | `src/scope-teardown.steps.ts` |
| Every AfterRule hook runs when one fails, once per rule, between the feature's hooks | `scope-teardown.feature` | `rule: flaky teardown`, `rule: close connection` |
| A failed AfterFeature or AfterRule hook fails the run, not a scenario | `scope-teardown.feature`: the scenarios pass, the feature's suite fails | `feature: flaky teardown` |
| An After hook sees `scenario.status` and `scenario.error`, fixed before the first After hook runs; an AfterStep hook sees `step.status` and `step.error`, also for a step that threw | `after-hooks.feature` | `record outcome`, `step audit`, `step outcome` |
| A step with its own `timeout` fails with an error naming the step | `timeouts.feature`: "A step that overruns its own timeout fails and is named" | `src/timeouts.steps.ts` |
| A step inside its own timeout passes | `timeouts.feature`: "A step that finishes inside its own timeout passes" | |
| Without a timeout of its own, only the scenario timeout (`test.timeout`) applies | `timeouts.feature`: "A step without a timeout of its own may take longer", "The scenario timeout bounds a step without a timeout of its own" | |
| A step timeout longer than the scenario timeout does not extend it | `timeouts.feature`: "A step timeout longer than the scenario timeout does not extend it" | |
| A hook with its own `timeout` fails with an error naming the hook (`Before hook "warm cache" (src/timeouts.steps.ts:NN) timed out after 100ms`); an After hook then sees that error in `scenario.error` | `timeouts.feature`: "A hook that overruns its own timeout fails and is named" | `warm cache`, `setup outcome` |
| A timed-out After hook fails the scenario but does not stop the After hooks after it | `timeouts.feature`: "A timed-out After hook does not stop the hooks after it" | `flush metrics`, `close session` |
| Soft assertions (`ensure.soft`) run to the end of the step, which then fails listing every failure in order | `soft-assertions.feature`: "A step with failing soft checks runs to its end and lists every failure" | `src/soft-assertions.steps.ts` |
| A hard assertion in the same step is listed after the soft failures and stops the step there | `soft-assertions.feature`: "A hard assertion in the same step is listed after the soft failures" | |
| An error that is not an assertion (a precondition) is listed last | `soft-assertions.feature`: "A precondition error in the step is listed after the soft failures" | |
| `ensure.all(() => ...)` collects hard assertions and throws one aggregated error at the end of the block | `soft-assertions.feature`: "A block of hard assertions inside ensure.all is collected and reported once" | |
| Matcher values (`is.*`) print readably, and a matched one is not a difference in the diff | `soft-assertions.feature`: "Matcher values stand in for the parts of the order that vary", "A failed matcher value prints readably in the step failure" | |
| `ensure.eventually` retries a producer until the matcher passes, here a job that completes on its 3rd check | `async-assertions.feature`: "A repair job that completes after a few checks passes eventually" | `src/async-assertions.steps.ts` |
| A producer that throws counts as a failed attempt | `async-assertions.feature`: "A status check that fails now and then does not fail the step" | |
| `ensure(promise).resolves` checks a resolved value with any matcher, with `.not` | `async-assertions.feature`: "What a promise resolves to is checked with the usual matchers" | |
| A timed-out `eventually` shows the last value, the attempt count and the elapsed time | `async-assertions.feature`: "A repair job that never completes fails with its last status and the attempt count", "A status check that keeps failing is reported with its last error" | |
| `ensure.soft.eventually` failures are collected with the step's other soft checks | `async-assertions.feature`: "A soft eventually failure is collected with the other soft checks" | |
| A promise that rejects fails `resolves` | `async-assertions.feature`: "A promise that rejects fails resolves and names the rejection" | |
| An async assertion that is not awaited fails the step with `AM5001`, naming the matcher and the line | `async-assertions.feature`: "A forgotten await fails the step, naming the matcher and the line", "A forgotten resolves is caught even when the check would have failed" | |
| A step that times out runs its step-end finalizers: an `ensure.eventually` still polling is stopped, and the timeout is the step's error | `async-assertions.feature`: "A step that times out stops the eventually that was still polling" | `src/async-assertions.steps.ts` |
| A check that is awaited and whose failure the step handles is not flagged | `async-assertions.feature`: "A rejection that the step handles is not a forgotten await" | |

Scenarios tagged `@expected-failure` fail on purpose. Running the features
directly (`pnpm run features`) shows them as failures; the integration test
asserts exactly how each one fails.

### What the example does not cover

- **The standalone runner and the process hooks.** The example runs on Vitest and Jest only. A failed
  `BeforeAll`, `AfterAll`, `BeforeRun` or `AfterRun` hook, and the summary line that names it in
  `autometa run --standalone`, are not part of it; `examples/cli-tags-dry-run` has them. The example declares
  no `BeforeRun` or `AfterRun`, which only the standalone runtime honours: Vitest and Jest refuse them (AM2534).
  It does not run on Playwright either. There a worker is the worker process, not a test file, so `BeforeAll`
  and `AfterAll` run once for every feature file the worker is given, where Vitest and Jest run them once for each file.

## Adopting it in your own suite

Restrict a hook to some scenarios with the `tags` option. The value is a tag
expression; the hook runs when it matches the scenario's feature, rule,
scenario and example tags. Use `or` to accept any of several tags.

```ts
Before({ tags: "@seed" }, ({ state, scenario }) => {
  seedDatabase(scenario.name);
});

Before({ tags: "@seed and not @readonly" }, seedWritable);

Before({ tags: "@admin or @support" }, signInStaff);
```

Give teardown hooks an `order` when the sequence matters. After hooks run from
the highest order to the lowest, and every one of them runs even if an earlier
one throws.

```ts
After({ order: 4 }, ({ scenario }) => saveScreenshot(scenario.name));
After({ order: 1 }, releaseResource); // runs last
```

When several After hooks fail, the runner shows a single error, "Multiple
errors occurred while running teardown hooks", with the individual errors on
its `cause`. To log each failure on its own, listen for error events:

```ts
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onError({ event }) {
    if (event.phase === "hook") {
      console.error(event.error);
    }
  },
});
```

and list the file under `events` in `autometa.config.ts`.

Give a slow step its own budget with `timeout`, as the options between the
expression and the handler: milliseconds, or a duration string such as `"200ms"`
or `"5s"`. When it overruns, it fails with an `ExecutionTimeoutError` naming the
step. The handler is not cancelled, only
abandoned, and the scenario timeout from `test.timeout` still bounds the whole
scenario.

```ts
When("the inventory service answers after {int}ms", { timeout: "200ms" }, async (ms: number) => {
  await sleep(ms);
});
```

A hook takes `timeout` too, and a `name` that the failure then uses. A hook that
overruns fails like one that threw: a `Before` hook stops the scenario, and every
`After` hook still runs. The `After` hooks see the timeout error as
`scenario.error`.

```ts
Before({ name: "warm cache", timeout: "100ms" }, async () => {
  await warmCache();
});
// Before hook "warm cache" (src/timeouts.steps.ts:34) timed out after 100ms
```

`BeforeRule` and `AfterRule` run once for each `Rule:` and read `rule.name` and
`rule.tags` (the rule's own tags and its feature's). `tags` on them is matched
against those. A scenario outside a rule never meets them.

```ts
BeforeRule({ name: "open the till", tags: "@billing" }, ({ rule }) => openTill(rule.name));
AfterRule({ name: "count the till" }, ({ rule }) => countTill(rule.name));
```

An `After` hook reads how the scenario went, and an `AfterStep` hook how its
step went. Compare with `"passed"` rather than listing every status.

```ts
After(({ scenario }) => {
  if (scenario.status !== "passed") {
    saveScreenshot(scenario.name, scenario.error);
  }
});
```

## Soft assertions: report every failure of a step

`ensure(x)` is hard: the first failed assertion throws and the step stops.
`ensure.soft(x)` collects its failure instead, so the next line still runs, and
the step fails when it ends, listing every failure in order. The step's world
carries `ensure`, so no setup is needed.

```ts
Then(
  "the totals are checked softly as {int} issues, {int} cities and {int} chunks",
  (issues: number, cities: number, chunks: number, { scenario, ensure }) => {
    const { totals } = orderOf(scenario.name);
    ensure.soft(totals.issues, { label: "totals.issues" }).toBe(issues);
    ensure.soft(totals.cities, { label: "totals.cities" }).toBe(cities);
    ensure.soft(totals.chunks, { label: "totals.chunks" }).toBe(chunks);
  }
);
```

When two of them fail, the step fails with one error:

```text
2 assertions failed

1) toBe [totals.issues]
   ensure(received).toBe(expected)
   ...
   Expected: 9
   Received: 2

2) toBe [totals.chunks]
   ensure(received).toBe(expected)
   ...
   Expected: 8
   Received: 4
```

A hard assertion in the same step still throws at once, and an error that is
not an assertion (a precondition such as an HTTP status check) also ends the
step; both are listed after the soft failures that came before them. Use
`ensure.all(() => { ... })` to collect a block of ordinary `ensure(...)`
assertions the same way.

## Async assertions: wait for the system, and never forget an await

`ensure.eventually(producer, { timeout, interval })` runs the producer again
until the matcher passes. Here a step waits for a repair job to complete, with
no sleep. The producer returns the job, so the matcher compares the job's own
fields.

```ts
Then(
  "the repair job eventually completes within {int} milliseconds",
  async (timeout: number, { scenario, ensure }) => {
    const service = serviceOf(scenario.name);
    await ensure
      .eventually(() => service.status(), { timeout, interval: 20 })
      .toMatchObject({ status: "completed" });
  }
);
```

A producer that throws counts as a failed attempt. When the time is up, the step
fails with the last value (or error), the attempt count and the elapsed time:

```text
ensure.eventually: toMatchObject did not pass after 12 attempts over 251ms (the 250ms timeout was reached)

Last value: { id: 'job-1', status: 'running', totals: { chunks: 4 } }

The matcher failed on it with:
  ...

Matcher: eventually.toMatchObject
```

`ensure(promise).resolves` checks what a promise resolved to, and
`ensure.soft.eventually(...)` collects its failure like any soft check.

An async assertion must be awaited. One that is not can never fail the step, so
the runner fails the step when it ends, naming the matcher and the line:

```text
AM5001: un-awaited assertion 'eventually.toMatchObject' at src/async-assertions.steps.ts:136
  it had not finished when the step ended
An async assertion can only fail the step when it is awaited: add `await` before it (or return it from the step).
```

## How the integration test works

`integration/run-fixture.ts` starts the real runner as a child process on
`features/`, using the same configuration as `pnpm run features`
(`vitest.config.ts`, with the Autometa Vitest plugin) or `pnpm run
features:jest` (`jest.config.cjs`, with the Autometa Jest transformer). It reads
the runner's JSON report for scenario status and error messages.

Hooks that run after a scenario has finished cannot be checked from a step, so
the fixture also writes every hook and step it runs to a journal file
(`src/journal.ts`), named by `HOOK_SEMANTICS_JOURNAL`. The test reads it back
to check which hooks ran, and in what order.

Feature and rule hooks record under `feature.name` and `rule.name`, scenario
hooks under `scenario.name`, so the test can tell which feature or rule a hook
ran for and in what order.

`integration/hook-semantics.suite.ts` holds the assertions, shared by
`vitest-runner.test.ts` and `jest-runner.test.ts`.

## Running it

From the repository root, after `pnpm install` and `pnpm build`:

```sh
pnpm --filter @autometa/examples-hook-semantics run test:integration  # the integration test
pnpm --filter @autometa/examples-hook-semantics run features          # the features, through Vitest
pnpm --filter @autometa/examples-hook-semantics run features:jest     # the features, through Jest
```

The integration test passes on both runners:

```text
 ✓ integration/vitest-runner.test.ts  (56 tests)
 ✓ integration/jest-runner.test.ts  (56 tests)
 Test Files  2 passed (2)
```

`features` and `features:jest` are expected to fail: 22 of the 44 scenarios are
tagged `@expected-failure` and fail on purpose, and the `scope-teardown.feature`
suite fails because its `AfterFeature` and `AfterRule` hooks throw. Vitest ends
with `Tests  22 failed | 22 passed (44)`, and Jest with `Tests:  22 failed, 22
passed, 44 total`. The integration test is what asserts that each one fails the
way it should.

`features:jest` passes `--no-cache`. The Jest transformer bakes the resolved
`autometa.config.ts` (step and event files, runtime config) into each
transformed `.feature` module, and Jest's cache key does not include that file,
so a warm cache would miss config changes.
