---
title: "Hooks & Lifecycle"
sidebar_label: "Lifecycle and scopes"
description: "The order hooks run in, and the run, worker, feature and scenario scopes they belong to."
slug: /concepts/lifecycle-and-scopes
---

# Hooks & Lifecycle

A hook is a function you register on a node of the suite tree, to run at a fixed point of a run. A node's hooks run for the features of that node and the nodes below it (under `stepScoping: "global"`, for every feature: see [Hooks and step scoping](#hooks-and-step-scoping)). This page lists the hooks, the order they run in, the world each one receives, and what happens when one fails.

## The hooks

| Hook | Runs | Its world |
| --- | --- | --- |
| `BeforeRun`, `AfterRun` | once per run: everything one command runs. Standalone runtime only; on Vitest, Jest and Playwright a feature they reach does not load ([AM2534](../reference/technical/error-codes.md#am2534)) | the run world |
| `BeforeAll`, `AfterAll` | once per worker: one test file on Vitest and Jest, the worker process on Playwright, the whole run on standalone with one worker, the worker process with `--workers` (see [Scopes on each host](../reference/api/suite-tree-api.md#scopes-on-each-host)) | the worker world |
| `BeforeFeature`, `AfterFeature` | before the first scenario and after the last of a feature file | the feature world |
| `BeforeRule`, `AfterRule` | before the first scenario and after the last of each `Rule:` in a feature file | the feature world, plus `rule` |
| `Before`, `After` | before and after each scenario | the scenario world |
| `BeforeStep`, `AfterStep` | before and after each step | the step world |

What each world carries is in the [reference](../reference/api/suite-tree-api.md#where-a-world-is-and-how-things-went): `feature` on every world of feature scope or narrower, `rule` on the world of `BeforeRule` and `AfterRule` only, `scenario.example` for a row of an outline, a step's `keyword` and `line`, `step.status` and `step.error` in `AfterStep`, and `scenario.status` and `scenario.error` in `After`. `AfterStep` runs after a step that failed, so it can see why; it does not run for a step that never started because an earlier one failed. The scenario's status is fixed before the first `After` hook runs, so a later `After` hook sees what an earlier one saw.

A node's file destructures the hooks it needs, the way it destructures `Given`, `When` and `Then`:

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();
export const { Given, BeforeRun, BeforeAll, BeforeFeature, Before, BeforeStep, AfterStep, After, AfterFeature, AfterAll, AfterRun } = root;
```

A Gherkin `Rule:` has `BeforeRule` and `AfterRule` (see [Hooks for a rule](#hooks-for-a-rule)). Scenario outlines have no hooks of their own: use `Before` and `After` with a tag when something should happen for an outline's rows (see [Hook tags](#hook-tags-filtering)).

## Execution order

This diagram shows the order for one run with one feature file and two scenarios:

```mermaid
sequenceDiagram
  participant Run
  participant Feature
  participant Scenario
  participant Step

  Run->>Run: BeforeRun
  Run->>Run: BeforeAll
  Feature->>Feature: BeforeFeature
  loop each Scenario / Example
    Scenario->>Scenario: Before
    loop each Step
      Step->>Step: BeforeStep
      Step->>Step: Step definition
      Step->>Step: AfterStep
    end
    Scenario->>Scenario: After
  end
  Feature->>Feature: AfterFeature
  Run->>Run: AfterAll
  Run->>Run: AfterRun
```

A project you can run shows it. Every hook writes its name to a file:

```ts title="src/suite.ts"
import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const trace = (label: string): void => appendFileSync("lifecycle.log", `${label}\n`);

export const root = defineSuite();
export const { Given, BeforeRun, BeforeAll, BeforeFeature, Before, BeforeStep, AfterStep, After, AfterFeature, AfterAll, AfterRun } = root;

BeforeRun(() => trace("BeforeRun"));
BeforeAll(() => trace("BeforeAll"));
BeforeFeature(() => trace("BeforeFeature"));
Before(() => trace("Before"));
BeforeStep(() => trace("BeforeStep"));
AfterStep(() => trace("AfterStep"));
After(() => trace("After"));
AfterFeature(() => trace("AfterFeature"));
AfterAll(() => trace("AfterAll"));
AfterRun(() => trace("AfterRun"));

Given("the till is open", () => trace("  step"));
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["src/suite.ts"] },
  },
});
```

```gherkin title="features/till.feature"
Feature: Till

  Scenario: First
    Given the till is open

  Scenario: Second
    Given the till is open
```

After `pnpm exec autometa run --standalone`, `lifecycle.log` reads (`BeforeRun` and `AfterRun` are the run's, and only the standalone runtime is one process for the whole run; on Vitest, Jest and Playwright write `BeforeAll` and `AfterAll`, or see [AM2534](../reference/technical/error-codes.md#am2534)):

```text
BeforeRun
BeforeAll
BeforeFeature
Before
BeforeStep
  step
AfterStep
After
Before
BeforeStep
  step
AfterStep
After
AfterFeature
AfterAll
AfterRun
```

`BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` belong to the host's process, not to a feature: they run once however many feature files there are, for the worker (`BeforeAll`, `AfterAll`) and for the whole run (`BeforeRun`, `AfterRun`, standalone runtime only). [Run-wide and worker-wide hooks](#run-wide-and-worker-wide-hooks) says what each is on each host.

### Backgrounds

A scenario runs the Feature's `Background` steps first, then its Rule's `Background` steps, then its own steps. Each
Background step is a step of the scenario like any other, with its own step hooks and events, and it owns what it
attaches.

```gherkin title="features/loyalty.feature" file=examples/cli-tags-dry-run/configs/rule-background/features/loyalty.feature region=backgrounds
Feature: Loyalty points

  Background:
    Given the café is open

  Rule: Members pay with points

    Background:
      Given Maya has 20 loyalty points

    Scenario: Maya pays for an espresso
      When Maya pays 5 points for an espresso
      Then Maya has 15 points left
```

```ts title="steps/loyalty.steps.ts" file=examples/cli-tags-dry-run/configs/rule-background/steps/loyalty.steps.ts region=rule-background-step
Given("Maya has {int} loyalty points", (points: number, { app, attach }) => {
  app.card.points = points;
  // Recorded on this Background step, in every scenario of the Rule.
  attach("loyalty card", { member: "Maya", points });
});
```

### Hooks for a rule

`BeforeRule` runs once before the first scenario of each `Rule:` block, after `BeforeFeature`. `AfterRule` runs once after the rule's last scenario, before `AfterFeature`. A feature with two rules runs each hook twice, once per rule, and a scenario written outside any `Rule:` is not in a rule: no rule hook runs for it. A feature with no rule never runs them.

```ts title="src/suite.ts"
import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const trace = (label: string): void => appendFileSync("rules.log", `${label}\n`);

export const root = defineSuite();
export const { Given, BeforeFeature, BeforeRule, AfterRule, AfterFeature } = root;

BeforeFeature(() => trace("BeforeFeature"));
BeforeRule(({ rule }) => trace(`BeforeRule ${rule.name}`));
AfterRule(({ rule }) => trace(`AfterRule ${rule.name}`));
AfterFeature(() => trace("AfterFeature"));

Given("the till is open", () => trace("  step"));
```

```gherkin title="features/shift.feature"
Feature: Shift

  Scenario: Before opening
    Given the till is open

  Rule: Mornings

    Scenario: First customer
      Given the till is open

    Scenario: Second customer
      Given the till is open

  Rule: Evenings

    Scenario: Last customer
      Given the till is open
```

After `pnpm exec autometa run`, `rules.log` reads:

```text
BeforeFeature
  step
BeforeRule Mornings
  step
  step
AfterRule Mornings
BeforeRule Evenings
  step
AfterRule Evenings
AfterFeature
```

The scenario `Before opening` is written above every rule, so it runs first and meets neither hook. The hooks of a node run for the features of that node and the nodes below it, in the order [Hook ordering](#hook-ordering) gives: `order`, then the root's `BeforeRule` before a group's, and the group's `AfterRule` before the root's.

The hook's world is the feature world plus `rule`: `rule.name` is the rule's name and `rule.tags` its tags together with its feature's. It has no `state` and no `scenario`. A `cleanup.add(...)` made in a rule hook runs when the rule ends, after its `AfterRule` hooks. Scenario and step worlds have no `rule`.

## Hook ordering

Two hooks that are due at the same point run in this order:

1. **`order`.** `Before*` hooks run the lowest `order` first. `After*` hooks run the highest `order` first. The default is `5`.
2. **The node.** On equal `order`, `Before*` hooks run root first, then the group's, then the module's. `After*` hooks run the other way round: the module's, then the group's, then the root's.
3. **Registration.** Within one node, `Before*` hooks run in the order they were registered, which is the order the files loaded in and then the order of the calls in a file. `After*` hooks run in the reverse of it.

Teardown is the mirror image of setup. Whatever a `Before*` hook opened, the `After*` hooks of the same node or a deeper one close first, so a module's teardown can still use a resource the root opened. `order` applies across nodes: a group's `Before({ order: 1 }, ...)` runs before the root's default-order `Before`.

### Hooks across the root, a group and a module

A project with a group and a module under it. Each node has a `Before` and an `After` hook that write a line to `audit.log`:

```ts title="src/support/audit.ts"
import { appendFileSync } from "node:fs";

export const audit = (label: string): void => appendFileSync("audit.log", `${label}\n`);
```

```ts title="src/suite.ts (the root)"
import { defineSuite } from "@autometa/autometa";
import { audit } from "./support/audit";

export const root = defineSuite();
export const { Before, After } = root;

Before(() => audit("before root"));
After(() => audit("after root"));
```

```ts title="src/groups/api/node.ts (the api group)"
import { root } from "../../suite";
import { audit } from "../../support/audit";

export const api = root.group("api");
export const { Before, After } = api;

Before(() => audit("before api"));
After(() => audit("after api"));
```

```ts title="src/groups/api/billing/node.ts (the billing module)"
import { api } from "../node";

export const billing = api.module("billing");
export const { Given, Before, After } = billing;
```

```ts title="src/groups/api/billing/billing.steps.ts"
import { audit } from "../../../support/audit";
import { After, Before, Given } from "#groups/api/billing";

Before(() => audit("before api/billing"));
After(() => audit("after api/billing"));
Given("an invoice is due", () => audit("step"));
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["src/groups"],
      steps: ["src/suite.ts", "src/groups/**/node.ts", "src/groups/**/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: { api: { root: "src/groups/api", modules: ["billing"] } },
    },
  },
});
```

`#groups/*` is a Node import alias in `package.json` (`"imports": { "#groups/*": "./src/groups/*/node.ts" }`). A step file imports its node through it, so the file does not need a relative path to `node.ts`.

```gherkin title="src/groups/api/billing/invoice.feature"
Feature: Invoices

  Scenario: Setup runs outside in and teardown unwinds it
    Given an invoice is due
```

After `pnpm exec autometa run`, `audit.log` reads:

| Line | Phase | Node |
| --- | --- | --- |
| `before root` | setup | root |
| `before api` | setup | group |
| `before api/billing` | setup | module |
| `step` | the scenario | module |
| `after api/billing` | teardown | module |
| `after api` | teardown | group |
| `after root` | teardown | root |

The module's `After` runs first and the root's last, so a group's teardown can still use a resource the root opened. The order is decided by the project plan, not by the host, so the same lines come out under `autometa run --standalone` and under Vitest. It holds for `BeforeStep`/`AfterStep` and `BeforeFeature`/`AfterFeature` too. A hook belongs to the node it was registered on, whichever file the call is in.

### Hooks and step scoping

Hooks follow the same rule as steps. Under `modules.stepScoping: "scoped"` a hook reaches the features of the node it is registered on and the nodes below it, so a group's hook never runs for a root feature. Under `"global"` a step of any node is visible to every feature, and so is every hook: a root feature that says `Given a shop step` runs the `shop` group's `Before` and `After` hooks along with the root's, in the order above (the root's first, the group's after it, and the teardown the other way round). A hook that a step relies on, such as one that opens the till the shop step reads, then runs wherever the step does.

```ts title="src/groups/shop/node.ts"
import { root } from "../../suite";

export const shop = root.group("shop", {});
```

```ts title="src/groups/shop/shop.steps.ts"
import { shop } from "./node";

shop.Before(({ state }) => {
  state.till = "open";
});
shop.Given("a shop step runs", () => {
  // under "global", a root feature that uses this step has had the Before above run first
});
```

A tag expression on a hook still narrows it under either setting: `Before({ tags: "@checkout" }, ...)` runs only for scenarios that carry the tag, whichever node the feature is on.

### Setting an explicit order

Give a hook an `order` to place it elsewhere. `order` is compared before the node, so it means the same thing for every node:

```ts
Before({ order: 1 }, ({ log }) => {
  log("start the stub server");   // before every default-order Before, wherever it is declared
});
```

If a teardown must run root first, give the root's `After` the highest `order`:

```ts title="src/suite.ts"
After({ order: 7 }, () => audit("after root"));
```

```ts title="src/groups/api/node.ts"
After({ order: 6 }, () => audit("after api"));
```

```ts title="src/groups/api/billing/billing.steps.ts"
After({ order: 5 }, () => audit("after api/billing"));
```

`audit.log` then ends `after root`, `after api`, `after api/billing`. Prefer the default: it is the order that lets a group's teardown use what the root's setup opened.

## What a hook receives

A hook handler receives the world of its scope, as a parameter and as `this`. The scopes are the ones fixtures use (see [Scopes](../reference/api/suite-tree-api.md#scopes)):

| Hook | World | What it holds |
| --- | --- | --- |
| `BeforeRun`, `AfterRun` | run | `env`, `log`, `signal`, `cleanup`, `ensure`, `is`, and `app` with the run-scoped fixtures. No `state`, no `scenario` |
| `BeforeAll`, `AfterAll` | worker | the same, with the worker-scoped fixtures too |
| `BeforeFeature`, `AfterFeature` | feature | the same, with the feature-scoped fixtures too. No `state` |
| `BeforeRule`, `AfterRule` | feature | the same as a feature hook's, plus `rule` (`name` and `tags`). There is no rule scope for a fixture. No `state` |
| `Before`, `After` | scenario | everything above, plus `state`, `scenario`, `attach` and `skip` |
| `BeforeStep`, `AfterStep` | step | the scenario's world, plus `step`. A hook has no `table` or `docString`: they belong to the step's own handler, which declares them |

```ts
Before(({ scenario, state, log }) => {
  log(`starting ${scenario.name}`);
  state.customer = "a walk-in customer";
});
```

A fresh scenario world is made for every scenario, so what a `Before` hook stores in `state` is the scenario's alone and is gone when it ends. The feature, worker and run worlds are shared by the scenarios that run under them, so treat them as read-only unless you mean to share the change. A hook's world has the fixtures its scope can read, and no wider: a `BeforeFeature` or `BeforeRule` hook cannot read a scenario-scoped fixture. See [Fixtures](../reference/api/suite-tree-api.md#fixtures).

## Registering hooks

A hook is registered by calling it on the node, with an optional options object first:

```ts title="src/groups/orders/orders.steps.ts"
import { After, Before } from "#groups/orders";

Before(({ state }) => {
  state.customer = "a walk-in customer";
});

Before({ tags: "@database", order: 1 }, async ({ app }) => {
  await app.db.seed();
});

After(({ cleanup }) => {
  cleanup.add("close the tab", () => { /* runs after every After hook */ });
});
```

The options are `tags` (a tag expression), `order` (a number), `name` (what the hook is called in its failures and reports) and `timeout`; see [Hook options](../reference/api/suite-tree-api.md#hook-options). There is no chained `.tags(...)` or `.order(...)`.

## Hook tags (filtering)

A hook with `tags` only runs when the effective tags of the thing it is running for match. Hooks without tags run every time. `tags` is one [Cucumber tag expression](https://github.com/cucumber/tag-expressions): `@a`, `not @a`, `@a and not @b`, `(@a or @b) and @c`. Write `or` inside the expression when any of several tags should select the hook.

- For `Before`, `After`, `BeforeStep` and `AfterStep` the effective tags are the feature's, the rule's, the scenario's or outline's, and the example's, merged: the tags written in the `.feature` file, and tags set on the scope in code.
- For `BeforeFeature` and `AfterFeature` the hook is matched against the feature's own tags.
- For `BeforeRule` and `AfterRule` the hook is matched against the rule's tags and its feature's. `BeforeRule({ tags: "@morning" }, ...)` runs only for the rules tagged `@morning`, and `BeforeRule({ tags: "@shift" }, ...)` runs for every rule of a feature tagged `@shift`.
- A blank `tags` string runs every time.

### Worked example

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: { ran: slot<string[]>(), traced: slot<number>() },
});
export const { Before, BeforeStep, BeforeFeature, Then } = root;

Before(({ state }) => {
  state.ran = ["always"];
  state.traced = 0;
});
Before({ tags: "@seed" }, ({ state }) => state.ran.push("seed"));
Before({ tags: "@seed and not @readonly" }, ({ state }) => state.ran.push("seed-writable"));
Before({ tags: "@admin or @support" }, ({ state }) => state.ran.push("staff"));
Before({ tags: "@eu" }, ({ state }) => state.ran.push("eu-only"));
Before({ tags: "@billing" }, ({ state }) => state.ran.push("billing"));

// Step hooks use the scenario's effective tags too.
BeforeStep({ tags: "@trace" }, ({ state }) => {
  state.traced += 1;
});

// A feature hook is matched against the feature's own tags.
BeforeFeature({ tags: "@hook-tags" }, ({ log }) => log("feature setup: hook-tags"));

Then("the setup hooks that ran were {string}", (expected: string, { state, ensure }) => {
  const sorted = (text: string) => text.split(",").map((entry) => entry.trim()).sort().join(", ");
  ensure(sorted(state.ran.join(", "))).toBe(sorted(expected));
});

Then("{int} steps were traced", (count: number, { state, ensure }) => {
  ensure(state.traced).toBe(count);
});
```

```gherkin title="features/hook-tags.feature"
@hook-tags
Feature: Tag-filtered hooks

  Scenario: An untagged scenario only gets the untagged hooks
    Then the setup hooks that ran were "always"

  @seed
  Scenario: A scenario tag selects the hooks that ask for it
    Then the setup hooks that ran were "always, seed, seed-writable"

  @seed @readonly
  Scenario: A tag expression can exclude a scenario
    Then the setup hooks that ran were "always, seed"

  @support
  Scenario: An or expression means any one of the tags
    Then the setup hooks that ran were "always, staff"

  Scenario Outline: Example tags select hooks per example row (<region>)
    Then the setup hooks that ran were "<hooks>"

    @eu
    Examples: European rows
      | region | hooks           |
      | EU     | always, eu-only |

    Examples: Other rows
      | region | hooks  |
      | US     | always |

  @trace
  Scenario: A step hook with a tag runs before each step of the scenario
    Then the setup hooks that ran were "always"
    And 2 steps were traced

  @billing
  Rule: Rule tags are inherited by the scenarios in the rule

    Scenario: A scenario inside a tagged rule gets the rule's hooks
      Then the setup hooks that ran were "always, billing"

    @seed
    Scenario: Rule and scenario tags combine
      Then the setup hooks that ran were "always, billing, seed, seed-writable"
```

Every scenario passes. The step hook runs before each step, the step that checks the count included, so the traced scenario's second step sees `2`. `feature setup: hook-tags` is logged once for the feature.

Hook tags only decide whether a hook runs. Which scenarios run is decided separately: by `test.tagFilter` in `autometa.config.ts`, which can be overridden at run time with `--tags` / `-t` or the `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` environment variables (see [CLI: Tag filtering](../reference/technical/cli.md#tag-filtering)).

A scenario with no steps of its own is skipped before it starts (reason `no-steps`), so none of its hooks run and none of its fixtures are built, and the Background is not added to it. See [A scenario with no steps](../guide/authoring.md#a-scenario-with-no-steps).

## Hook failures

- **Before hooks are fail-fast.** If a `Before*` hook throws, the remaining `Before*` hooks of that phase and the
  scenario's steps are skipped. The scenario's `After*` hooks still run.
- **A failed `BeforeFeature`, `BeforeRule`, `BeforeRun` or `BeforeAll` hook fails the scenarios that need it.** Every scenario of the
  feature (of the rule, for `BeforeRule`; for `BeforeRun` and `BeforeAll`, of every feature that needs the hook) is reported as failed with the hook's
  error, and runs none of its own hooks or steps. Its `After*` hooks still run, as for a failed `Before` hook, and the
  run exits non-zero. The standalone runtime (and its Messages stream) and Jest report the scenarios as failed; Vitest does not run them
  and fails the file. See [When a feature or process hook fails](../reference/api/suite-tree-api.md#when-a-feature-or-process-hook-fails).
- **After hooks always all run.** `AfterStep`, `After`, `AfterRule` and `AfterFeature` hooks each run even when an earlier hook in
  the same phase threw, so cleanup is never skipped by an unrelated failing cleanup. A hook that times out counts as a
  failure like any other.
- **World disposal still runs** after the `After` hooks, even when they failed. So do the scenario's `cleanup`
  functions and its fixtures' teardowns.

### How failures are reported

| What failed | Error the runner reports for the scenario |
| --- | --- |
| One `After*` hook | That hook's error, as thrown. |
| Several `After*` hooks in the same phase | `Error: Multiple errors occurred while running teardown hooks`, with the individual errors as an array on its `cause`. |
| A step (or `Before*` hook) **and** teardown (`After` hooks or world disposal) | `Error: Multiple errors occurred during scenario execution`, with `cause` holding the step error first, then the teardown error (itself a combined error if several After hooks failed). |
| A step handler **and** an `AfterStep` hook for that same step | The handler's error is the primary failure. The message holds both: the handler's message, then `The after-step hook also failed: <hook message>`. The step's `cause` is an array: the handler's error first, then the hook's. The hook's error no longer replaces the handler's. When the handler passes, the hook's error is reported as it is. |
| `AfterFeature` hooks | Reported against the feature suite, not against a scenario, because they run after all of its scenarios. The scenarios themselves stay passed, and the run fails: the standalone runtime exits 1, prints a line under the summary naming the hook and its error, and writes `success: false` at the end of the Messages stream. The same goes for `AfterRule`, `AfterAll` and `AfterRun`. |
| `BeforeRule` and `AfterRule` hooks | Reported as a feature hook's failure is. A failing `BeforeRule` fails the scenarios of that rule only (the feature's other scenarios and the other rules run) and stops the later `BeforeRule` hooks of that rule; a failing `AfterRule` leaves the scenarios as they were and fails the run, with a line naming the hook. Every `AfterRule` hook still runs, and so do the rule's cleanups. |

Every individual hook failure is also emitted as an `error` event with `phase: "hook"` while the hooks run, so a
listener sees each failure on its own even when the runner only prints the combined message:

```ts title="src/support/hook-errors.events.ts"
import { registerTestListener } from "@autometa/events";

registerTestListener({
  onError({ event }) {
    if (event.phase !== "hook") {
      return;
    }
    const message = event.error instanceof Error ? event.error.message : String(event.error);
    console.error(`[hook error] ${event.scenario?.name ?? "<no scenario>"}: ${message}`);
  },
});
```

A worked example, in a project whose root declares four `After` hooks. Each writes a line to `teardown.log` before it does its work:

```ts title="src/suite.ts"
import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();
export const { Given, After } = root;

const ran = (label: string): void => appendFileSync("teardown.log", `${label}\n`);

// After hooks run from the highest order to the lowest.
After({ order: 4 }, () => ran("save screenshot"));

After({ order: 3, tags: "@broken-report" }, () => {
  ran("upload report");
  throw new Error("upload report failed: storage unavailable");
});

After({ order: 2, tags: "@flaky-cleanup" }, () => {
  ran("flaky cleanup");
  throw new Error("flaky cleanup failed: database busy");
});

After({ order: 1 }, () => ran("release resource"));

Given("a resource is acquired", () => {});
```

```gherkin title="features/teardown.feature"
Feature: Teardown

  @flaky-cleanup
  Scenario: A failing After hook does not stop the hooks after it
    Given a resource is acquired

  @flaky-cleanup @broken-report
  Scenario: Several failing After hooks are reported together
    Given a resource is acquired
```

| Scenario | Hooks that ran, in order | Reported failure |
| --- | --- | --- |
| A failing After hook does not stop the hooks after it | save screenshot, flaky cleanup (threw), release resource | `Error: flaky cleanup failed: database busy` |
| Several failing After hooks are reported together | save screenshot, upload report (threw), flaky cleanup (threw), release resource | `Error: Multiple errors occurred while running teardown hooks`; the listener above prints `upload report failed: storage unavailable` and `flaky cleanup failed: database busy` |

To read the individual errors from a combined error in your own code (for example in a custom reporter), use its
`cause`:

```ts
const causes = Array.isArray((error as Error).cause) ? ((error as Error).cause as Error[]) : [error];
```

### Recorded source locations

A failure, a timeout and the Messages stream name where a hook or step was written as `file:line`. That location is the line
and column you wrote, on every runner. Vitest and Jest transform step files before they run, so the position the engine
reports is in the transformed code; Autometa asks the host runner (Vitest or Jest) to map the frame through its own
source map. The standalone runtime maps its bundles the same way.

```ts title="src/timeouts.steps.ts"
import { Before } from "./suite";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

Before({ name: "warm cache", timeout: "100ms" }, async () => {
  await sleep(400);
});
```

```text
Before hook "warm cache" (src/timeouts.steps.ts:5) timed out after 100ms
```

The line is the one the `Before(` call is on, whether you run Vitest, Jest or the standalone runtime. When a host cannot map a
frame (it has no source map for the file, or installs nothing that formats stacks), the location falls back to the
position in the transformed code: the file is still right, the line may be off.

## Step timeouts

A step takes a `timeout` option, between the expression and the handler: a number of milliseconds or a duration string such as `"5s"` or `"200ms"`. A hook takes the same `timeout` in its options ([Hook options](../reference/api/suite-tree-api.md#hook-options)); the scenario timeout still bounds a scenario including its hooks.

```ts
When("the report is generated", { timeout: 5000 }, async ({ app }) => {
  await app.reports.waitForCompletion();
});
```

When the handler has not settled within the timeout, the step fails with an `ExecutionTimeoutError` (exported from
`@autometa/executor` and `@autometa/autometa/executor`) that names the step, keyword and text:

```text
ExecutionTimeoutError: Step "When the inventory service answers after 800ms" timed out after 200ms
```

The error also has `subject` (`"step"`), `label` and `timeoutMs` properties.

A worked example, with the scenario timeout set to 1.5 seconds in config:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["src/suite.ts"] },
    test: {
      timeout: [1500, "ms"], // the scenario timeout: number | [value, unit] | { value, unit }
    },
  },
});
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite();
export const { When } = root;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

When("the inventory service answers after {int}ms", { timeout: 200 }, (ms: number) => sleep(ms));

// No timeout of its own: only the scenario timeout applies.
When("the report service answers after {int}ms", (ms: number) => sleep(ms));

// Longer than the scenario timeout, so the scenario timeout fires first.
When("the archive service answers after {int}ms", { timeout: 5000 }, (ms: number) => sleep(ms));
```

| Step text | Result under Vitest |
| --- | --- |
| `When the inventory service answers after 20ms` | passes |
| `When the inventory service answers after 800ms` | fails: `Step "When the inventory service answers after 800ms" timed out after 200ms` |
| `When the report service answers after 400ms` | passes: no step timeout, and well inside the scenario timeout |
| `When the report service answers after 3000ms` | fails with the runner's own scenario timeout (`Test timed out in 1500ms`) |
| `When the archive service answers after 3000ms` | fails with the runner's scenario timeout: a step timeout cannot extend the scenario timeout |

Things to know:

- Handlers cannot be cancelled: a timed-out handler may keep running in the background, but its result is ignored.
  Pass your own `AbortSignal` or client timeout when the work must actually stop. A step's `signal` is aborted when the step ends.
- A handler that never awaits fails too when it overruns, for steps and for hooks. A synchronous loop that runs past the
  limit and then returns (or throws) times the step or hook out, as an async handler that is still waiting does. The
  clock is read again when the handler settles, so one that finishes within its limit passes:

  ```ts
  When("the cache is rebuilt", { timeout: "20ms" }, () => {
    const end = Date.now() + 150;
    while (Date.now() < end) {
      // busy-wait: 150ms of synchronous work
    }
  });
  ```

  ```text
  ExecutionTimeoutError: Step "When the cache is rebuilt" timed out after 20ms
  ```
- A timed-out **step** still ends its step scope: step-end work runs before the step is reported. A `ensure.eventually`
  the step was awaiting is stopped (it does not keep polling to its own budget), and soft failures collected so far
  and un-awaited assertions are reported. The `ExecutionTimeoutError` stays the step's error; anything the step-end
  work reports is attached as its `cause`.
- A step timeout applies on top of the scenario timeout (`test.timeout` in config, or the scenario's own
  `timeout`), which still bounds the whole scenario including its hooks. Without a step `timeout`, only the
  scenario timeout applies.
- A timeout of `0` or less means "no timeout".

## Run-wide and worker-wide hooks

`BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` are the hooks for work that must happen once, not once per scenario: starting a stub service, opening a pool, writing a summary. Declare them on any node; their worlds hold the run-scoped and worker-scoped [fixtures](../reference/api/suite-tree-api.md#fixtures), so most setup is better written as a fixture whose teardown (`cleanup.add`) closes what the factory opened.

```ts title="src/suite.ts"
export const { BeforeAll, AfterAll } = root;

BeforeAll(({ log }) => log("the worker has started"));
AfterAll(({ log }) => log("the worker is ending"));
```

A run is everything one command runs, so `BeforeRun`, `AfterRun` and `run`-scoped fixtures load only where one process is the whole run: the standalone runtime. On Vitest, Jest and Playwright a feature that one of them reaches does not load ([AM2534](../reference/technical/error-codes.md#am2534)); declare `BeforeAll`, `AfterAll` and `worker` fixtures there, which is what the run's were on those hosts. What a "worker" is depends on the host (D-111): the standalone runtime is one process, or with `--workers` above `1` one worker process of several (and then no process is the whole run, so `BeforeRun`, `AfterRun` and `run` fixtures are refused there too, with advice to use `--workers 1`); on Vitest and Jest it is one test file, which is one feature file; on Playwright it is the worker process, so a `worker` fixture, `BeforeAll` and `AfterAll` happen once for every feature of every spec file the worker runs, and a failed test makes Playwright end the worker and start another. A fixture that must be new for each feature file is `{ scope: "feature" }`, with `BeforeFeature` / `AfterFeature`, on every host. The table is in the suite tree reference, [Scopes on each host](../reference/api/suite-tree-api.md#scopes-on-each-host). A `run` fixture's value is data: it holds no function, client or other class instance, because it is the one value every reader of the run gets, and it is frozen ([the rule](../reference/api/suite-tree-api.md#a-run-fixtures-value-is-data), [AM2535](../reference/technical/error-codes.md#am2535)). What is live is built in a `worker` fixture from it. A node whose `requires` the profile does not meet does not run these hooks either.

For side-effect imports that must happen before any steps register, put the module in `roots.support` (it loads before `roots.steps`, for every feature, under every runner):

```ts title="autometa.config.ts (side-effect module)"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features"],
      support: ["./src/support/setup.ts"],
      steps: ["./src/suite.ts"],
    },
  },
});
```

If you need something that the host runner provides (Vitest's `globalSetup`, Jest's `globalSetup`, Playwright's `globalSetup`), use it directly: Autometa does not wrap it.
