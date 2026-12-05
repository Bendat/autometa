---
sidebar_position: 2
---

# Hooks & Lifecycle

Autometa provides a rich set of hooks to manage the lifecycle of your tests. These hooks allow you to execute code at specific points in the test execution process.

## Execution Order

This diagram shows the execution order of Autometa hooks during a single feature run:

```mermaid
sequenceDiagram
  participant Feature
  participant Rule
  participant Outline as ScenarioOutline
  participant Scenario
  participant Step

  Feature->>Feature: BeforeFeature
  alt Feature has Rule blocks
    loop each Rule
      Rule->>Rule: BeforeRule
      Note over Rule,Scenario: Scenarios may also be Scenario Outlines
      loop each Scenario / Example
        Outline->>Outline: BeforeScenarioOutline (optional)
        Scenario->>Scenario: BeforeScenario
        loop each Step
          Step->>Step: BeforeStep
          Step->>Step: Step definition
          Step->>Step: AfterStep
        end
        Scenario->>Scenario: AfterScenario
        Outline->>Outline: AfterScenarioOutline (optional)
      end
      Rule->>Rule: AfterRule
    end
  else No Rule blocks
    loop each Scenario / Example
      Outline->>Outline: BeforeScenarioOutline (optional)
      Scenario->>Scenario: BeforeScenario
      loop each Step
        Step->>Step: BeforeStep
        Step->>Step: Step definition
        Step->>Step: AfterStep
      end
      Scenario->>Scenario: AfterScenario
      Outline->>Outline: AfterScenarioOutline (optional)
    end
  end
  Feature->>Feature: AfterFeature
```

Suite-level setup/teardown (run once per test process) is intentionally handled by your **host runner** (Vitest/Jest/Playwright) or by modules you load via `roots.support` / `roots.hooks` (see below).

## Hook Ordering

Hook ordering is determined by:

1. `order` (lower runs first for `Before*`, higher runs first for `After*`)
2. scope depth (more nested hooks run first for `Before*`, and last for `After*`)
3. the node the hook's file sits on: for `Before*` the root's hooks, then the group's, then the module's; for `After*` the module's, then the group's, then the root's
4. registration order, which is the order the files loaded in: `Before*` hooks in that order, `After*` hooks in the reverse of it

By default, hooks have an order of `5`. Teardown is the mirror image of setup: every comparison above runs the other way for `After*`, so what a `Before*` hook opened, the `After*` hooks of the same or a deeper node close first.

### Hooks across the root, a group and a module

In a project with groups (`modules.groups` in the config), hooks of equal `order` run **root first, then group, then module** for `Before*`, and **module first, then group, then root** for `After*`. Whatever order the files happened to load in, a group's `After*` hook always runs before the root's `After*` hook closes what the root's `Before*` hook opened. Within one node, `Before*` hooks run in the order they were registered and `After*` hooks in the reverse. This is the same node rule that breaks a tie between steps ([discovery](./discovery.md)), and it holds under every runner: the standalone runtime, Vitest, Jest and Playwright. It covers `BeforeScenario`/`AfterScenario`, `BeforeStep`/`AfterStep` and `BeforeFeature`/`AfterFeature` alike. A hook belongs to the node its file sits on, as a step does: `src/steps/` is the root, `src/groups/api/hooks.steps.ts` is the `api` group and `src/groups/api/billing/steps/billing.steps.ts` is its `billing` module.

A complete project you can run. The trace helper writes each label to a file, so the order is easy to read:

```ts title="support/audit.ts"
import { appendFileSync } from "node:fs";

export const audit = (label: string): void => appendFileSync("audit.log", `${label}\n`);
```

```ts title="steps/base-runner.ts"
import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
```

```ts title="steps/root.steps.ts (the root's environment and hooks)"
import { audit } from "../support/audit";
import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
const { BeforeScenario, AfterScenario } = stepsEnvironment;

BeforeScenario("open the connection", () => audit("before root"));
AfterScenario("close the connection", () => audit("after root"));
```

```ts title="groups/api/autometa.steps.ts (the api group's environment and hooks)"
import { audit } from "../../support/audit";
import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("api").steps();
const { BeforeScenario, AfterScenario } = stepsEnvironment;

BeforeScenario("sign in as an api admin", () => audit("before api"));
AfterScenario("sign out", () => audit("after api"));
```

```ts title="groups/api/billing/steps/billing.steps.ts (the billing module)"
import { audit } from "../../../../support/audit";
import { stepsEnvironment } from "../../autometa.steps";

const { Given, BeforeScenario, AfterScenario } = stepsEnvironment;

BeforeScenario("open an invoice", () => audit("before api/billing"));
AfterScenario("void the invoice", () => audit("after api/billing"));
Given("an invoice is due", () => audit("step"));
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["groups"],
      // Listed module first and root last on purpose: the order the files load in does not matter.
      steps: [
        "groups/api/billing/steps/*.steps.ts",
        "groups/api/*.steps.ts",
        "steps/*.steps.ts",
      ],
    },
    modules: {
      stepScoping: "scoped",
      groups: { api: { root: "groups/api", modules: ["billing"] } },
    },
  },
});
```

```gherkin title="groups/api/billing/invoice.feature"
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

The module's `after` runs first and the root's last, so a group's teardown can still use a resource the root opened. The same trace comes out under Vitest, Jest, Playwright and `autometa run --standalone`; the conformance kit's `hooks/order` case checks all six hook kinds under every runner, and `hooks/teardown-unwinds-setup` checks the resource case above.

### Needing the old order

Before this change, `After*` hooks of equal `order` ran in the same root, group, module sequence as `Before*` hooks. If a teardown must still run root first, say so with explicit `order` values. Higher runs first for `After*`, so give the root the highest:

```ts title="steps/root.steps.ts"
AfterScenario("close the connection", () => audit("after root")).order(7);
```

```ts title="groups/api/autometa.steps.ts"
AfterScenario("sign out", () => audit("after api")).order(6);
```

```ts title="groups/api/billing/steps/billing.steps.ts"
AfterScenario("void the invoice", () => audit("after api/billing")).order(5);
```

`audit.log` then ends `after root`, `after api`, `after api/billing`. An explicit `order` is always compared before the node, so it means the same thing under both rules. Prefer the default: it is the order that lets a group's teardown use what the root's setup opened.

### Setting an explicit order

Give a hook an explicit `order` to place it elsewhere; `order` is compared before the node.

```ts
BeforeScenario("start a stub server", ({ world }) => {
  void world;
}).order(1);
```

You can also set `order` via the options object:

```ts
BeforeScenario(
  "start a stub server",
  ({ world }) => {
    void world;
  },
  { order: 1 }
);
```

## Worlds Per Scope

Autometa always creates a fresh **scenario world** per scenario. It can *also* create “persistent” worlds for higher scopes, but only when needed:

- **Feature world**: created when you register `BeforeFeature`/`AfterFeature` hooks.
- **Rule world**: created when you register `BeforeRule`/`AfterRule` hooks.
- **Scenario outline world**: created when you register `BeforeScenarioOutline`/`AfterScenarioOutline` hooks.

When a persistent world exists, it becomes the `parent` world for the next nested scope (feature → rule → scenario outline → scenario).

This means:

- Feature hooks run with a **feature world**
- Rule hooks run with a **rule world**
- Scenario outline hooks run with a **scenario outline world**
- Scenario hooks + step definitions run with a **scenario world**

If you never register feature/rule/outline hooks, those worlds are never created—so scenarios run with just the scenario world.

```mermaid
flowchart TD
  FeatureWorld["Feature world (optional)"] --> RuleWorld["Rule world (optional)"]
  RuleWorld --> OutlineWorld["Scenario outline world (optional)"]
  OutlineWorld --> ScenarioWorld["Scenario world (always)"]
  FeatureWorld -. context.parent .-> RuleWorld
  RuleWorld -. context.parent .-> OutlineWorld
  OutlineWorld -. context.parent .-> ScenarioWorld
```

### Accessing parent worlds from a scenario

Autometa does not automatically add typed `world.feature` / `world.rule` properties. Instead:

- Your `.withWorld(...)` factory receives `context.parent` when a parent world exists.
- A non-enumerable `world.ancestors` array is attached, containing the parent world and its parents (nearest-first).

If you want selected values copied from the parent world into the child world, opt-in via `WORLD_INHERIT_KEYS`:

```ts
import { WORLD_INHERIT_KEYS } from "@autometa/runner";

export const worldDefaults = {
  baseUrl: "",
  [WORLD_INHERIT_KEYS]: ["baseUrl"] as const,
};
```

Because persistent worlds can be shared across many scenarios (including concurrent runs), treat them as read-only unless you intentionally want shared state.

## Hook Arguments

All hooks receive an object containing the `World` and other context information.

```ts
BeforeScenario(({ world, scope, metadata }) => {
  console.log(`Starting scenario: ${scope.name}`);
});
```

- **`world`**: The current scenario's world instance.
- **`scope`**: Information about the current scope (feature, scenario, etc.).
- **`metadata`**: Additional metadata about the hook execution.

## Registering Hooks

Hooks come from your exported `stepsEnvironment` (typically from `src/step-definitions.ts`):

```ts
// src/step-definitions.ts
export const stepsEnvironment = runner.steps();

export const {
  BeforeFeature,
  AfterFeature,
  BeforeRule,
  AfterRule,
  BeforeScenarioOutline,
  AfterScenarioOutline,
  BeforeScenario,
  AfterScenario,
  BeforeStep,
  AfterStep,
} = stepsEnvironment;

BeforeScenario(({ world }) => {
  world.db.connect();
});

AfterScenario(({ world }) => {
  world.db.disconnect();
});
```

## Hook Tags (Filtering)

A hook with `tags` only runs when the effective tags of the thing it is running for match. Hooks without tags run
every time. Pass `tags` in the options object, or chain `.tags(...)`:

```ts
BeforeScenario("seed the database", ({ world }) => {
	world.db.seed();
}, { tags: ["@database"] });

AfterScenario("clean the database", ({ world }) => {
	world.db.cleanup();
}, { tags: ["@database and not @readonly"] });

// Equivalent to passing `tags` in the options. Each call appends.
BeforeScenario("warm the cache", ({ world }) => world.cache.warm()).tags("@cache", ["@perf"]);

// Tags and order can be chained together.
AfterScenario("upload the report", ({ world }) => world.reports.upload())
	.tags("@reporting")
	.order(3);
```

**Semantics**

- Each entry in `tags` is a [Cucumber tag expression](https://github.com/cucumber/tag-expressions): `@a`, `not @a`,
  `@a and not @b`, `(@a or @b) and @c`.
- Entries are combined with **OR**: the hook runs if any entry matches. Use `and` inside a single expression when all
  tags are required. `.tags("@admin", "@support")` runs for `@admin` **or** `@support` scenarios.
- For scenario and step hooks (`BeforeScenario`, `AfterScenario`, `BeforeStep`, `AfterStep`) the effective tags are
  the feature, rule, scenario or outline, and example tags merged, including tags written in the `.feature` file and
  tags set on the scope in code.
- For `BeforeFeature`/`AfterFeature`, `BeforeRule`/`AfterRule` and `BeforeScenarioOutline`/`AfterScenarioOutline`,
  the hook is matched against the tags of that scope and its ancestors (a rule inherits the feature's tags).
- Blank entries are ignored. A hook whose entries are all blank runs every time.

### Worked example

```ts title="src/steps/hooks.steps.ts"
import { BeforeFeature, BeforeRule, BeforeScenario, BeforeStep, Then } from "../step-definitions";

BeforeScenario("always", ({ world }) => world.setupHooks.push("always"));
BeforeScenario("seed", ({ world }) => world.setupHooks.push("seed")).tags("@seed");
BeforeScenario("seed-writable", ({ world }) => world.setupHooks.push("seed-writable"), {
	tags: ["@seed and not @readonly"],
});
BeforeScenario("staff", ({ world }) => world.setupHooks.push("staff")).tags("@admin", "@support");
BeforeScenario("eu-only", ({ world }) => world.setupHooks.push("eu-only")).tags("@eu");
BeforeScenario("billing", ({ world }) => world.setupHooks.push("billing")).tags("@billing");

// Step hooks use the scenario's effective tags too.
BeforeStep("trace", ({ world }) => {
	world.traceCount += 1;
}).tags("@trace");

// Feature and rule hooks are matched against the feature's / rule's own tags.
BeforeFeature("announce the feature", () => console.log("feature setup: hook-tags")).tags("@hook-tags");
BeforeRule("load billing fixtures", () => console.log("rule setup: billing")).tags("@billing");

Then("the setup hooks that ran were {string}", (expected: string, world) => {
	const ran = [...world.setupHooks].sort().join(", ");
	const wanted = expected.split(",").map((entry) => entry.trim()).sort().join(", ");
	if (ran !== wanted) {
		throw new Error(`Expected setup hooks [${wanted}] but these ran: [${ran}]`);
	}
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
  Scenario: Several tag entries mean any one of them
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

  @billing
  Rule: Rule tags are inherited by the scenarios in the rule

    Scenario: A scenario inside a tagged rule gets the rule's hooks
      Then the setup hooks that ran were "always, billing"

    @seed
    Scenario: Rule and scenario tags combine
      Then the setup hooks that ran were "always, billing, seed, seed-writable"
```

Every scenario passes. `announce the feature` runs once for this feature (it is tagged `@hook-tags`), and
`load billing fixtures` runs once, for the `@billing` rule only.

Hook tags only decide whether a hook runs. Which scenarios run is decided separately: by `test.tagFilter` in
`autometa.config.ts`, which can be overridden at run time with `--tags` / `-t` or the `AUTOMETA_TAGS` and
`CUCUMBER_FILTER_TAGS` environment variables (see [CLI: Tag filtering](../reference/cli.md#tag-filtering)).

## Hook Failures

- **Before hooks are fail-fast.** If a `Before*` hook throws, the remaining `Before*` hooks of that phase and the
  scenario's steps are skipped. The scenario's `After*` hooks still run.
- **After hooks always all run.** `AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule` and
  `AfterFeature` hooks each run even when an earlier hook in the same phase threw, so cleanup is never skipped by an
  unrelated failing cleanup. A hook that times out counts as a failure like any other.
- **World disposal still runs** after the `AfterScenario` hooks, even when they failed.

### How failures are reported

| What failed | Error the runner reports for the scenario |
| --- | --- |
| One `After*` hook | That hook's error, as thrown. |
| Several `After*` hooks in the same phase | `Error: Multiple errors occurred while running teardown hooks`, with the individual errors as an array on its `cause`. |
| A step (or `Before*` hook) **and** teardown (`AfterScenario` hooks or world disposal) | `Error: Multiple errors occurred during scenario execution`, with `cause` holding the step error first, then the teardown error (itself a combined error if several After hooks failed). |
| A step handler **and** an `AfterStep` hook for that same step | The handler's error is the primary failure. The message holds both: the handler's message, then `The after-step hook also failed: <hook message>`. The step's `cause` is an array: the handler's error first, then the hook's. The hook's error no longer replaces the handler's. When the handler passes, the hook's error is reported as it is. |
| `AfterRule` / `AfterFeature` hooks | Reported against the rule or feature suite, not against a scenario, because they run after all of its scenarios. The scenarios themselves stay passed. |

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

A worked example:

```ts title="src/steps/teardown.steps.ts"
// After hooks run from the highest order to the lowest.
AfterScenario("save screenshot", ({ world }) => world.browser.screenshot()).order(4);

AfterScenario("upload report", () => {
	throw new Error("upload report failed: storage unavailable");
})
	.tags("@broken-report")
	.order(3);

AfterScenario("flaky cleanup", () => {
	throw new Error("flaky cleanup failed: database busy");
})
	.tags("@flaky-cleanup")
	.order(2);

AfterScenario("release resource", ({ world }) => world.resource.release()).order(1);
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

## Hook and Step Timeouts

Hooks and steps accept a `timeout` option: a number of milliseconds, a duration string (`'500ms'`, `'30s'`, `'2m'`,
`'1.5h'`), or `{ duration, unit }` with a unit of `"ms"`, `"s"`, `"m"` or `"h"`. A string that is not a duration
(`'30sec'`) fails with an error that lists the accepted forms; it does not wait zero time.

```ts
BeforeScenario("seed the database", async ({ world }) => {
	await world.db.seed();
}, { timeout: { duration: 10, unit: "s" } });

Given("the report is generated", async (world) => {
	await world.reports.waitForCompletion();
}, { timeout: "5s" });

// Hook options combine: tags, order and timeout.
AfterScenario("flush metrics", async ({ world }) => {
	await world.metrics.flush();
}, { tags: ["@metrics"], timeout: 100, order: 2 });
```

When the handler has not settled within the timeout, it fails with an `ExecutionTimeoutError` (exported from
`@autometa/executor` and `@autometa/core/executor`) that names the step (keyword and text) or the hook (type,
description and source file, line and column):

```text
ExecutionTimeoutError: Step "When the inventory service answers after 800ms" timed out after 200ms
ExecutionTimeoutError: Hook beforeScenario "warm cache" (/repo/src/steps/timeouts.steps.ts:42:1) timed out after 100ms
ExecutionTimeoutError: Hook afterScenario "flush metrics" (/repo/src/steps/timeouts.steps.ts:50:1) timed out after 100ms
```

The error also has `subject` (`"step"` or `"hook"`), `label` and `timeoutMs` properties. A hook without a description
is named by its type alone (`Hook beforeScenario (...) timed out after 100ms`).

A worked example, with the scenario timeout set to 1.5 seconds in config:

```ts title="autometa.config.ts"
export default defineConfig({
	default: {
		runner: "vitest",
		roots: { features: ["./features"], steps: ["./src/steps"] },
		test: {
			timeout: [1500, "ms"], // the scenario timeout: number | [value, unit] | { value, unit }
		},
	},
});
```

```ts title="src/steps/timeouts.steps.ts"
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

When("the inventory service answers after {int}ms", (ms: number) => sleep(ms), { timeout: 200 });

// No timeout of its own: only the scenario timeout applies.
When("the report service answers after {int}ms", (ms: number) => sleep(ms));

// Longer than the scenario timeout, so the scenario timeout fires first.
When("the archive service answers after {int}ms", (ms: number) => sleep(ms), {
	timeout: { duration: 5, unit: "s" },
});
```

| Step text | Result |
| --- | --- |
| `When the inventory service answers after 20ms` | passes |
| `When the inventory service answers after 800ms` | fails: `Step "When the inventory service answers after 800ms" timed out after 200ms` |
| `When the report service answers after 400ms` | passes: no step timeout, and well inside the scenario timeout |
| `When the report service answers after 3000ms` | fails with the runner's own scenario timeout (Vitest: `Test timed out in 1500ms`; Jest: `Exceeded timeout of 1500 ms for a test`) |
| `When the archive service answers after 3000ms` | fails with the runner's scenario timeout: a step timeout cannot extend the scenario timeout |

Things to know:

- Handlers cannot be cancelled: a timed-out handler may keep running in the background, but its result is ignored.
  Pass your own `AbortSignal` or client timeout when the work must actually stop.
- A timed-out **step** still ends its step scope: step-end work runs before the step is reported. A `ensure.eventually`
  the step was awaiting is stopped (it does not keep polling to its own budget), and soft failures collected so far
  and un-awaited assertions are reported. The `ExecutionTimeoutError` stays the step's error; anything the step-end
  work reports is attached as its `cause`. Hooks have no step scope, so a timed-out hook is only abandoned.
- A timed-out `After*` hook is treated like any other After hook failure: the remaining After hooks still run.
- Hook and step timeouts apply on top of the scenario timeout (`test.timeout` in config, or the scenario's own
  `timeout`), which still bounds the whole scenario including its hooks. Without a hook or step `timeout`, only the
  scenario timeout applies.
- A timeout of `0` or less means "no timeout".

## Global Hooks

Autometa does not provide a runner-agnostic `BeforeAll`/`AfterAll` hook surface from `stepsEnvironment`. For “run once” setup, use one of these patterns:

- **Host runner setup**: use the runner’s native mechanism (Vitest setup files, Jest `globalSetup`, Playwright `globalSetup`) when you need true once-per-process semantics.
- **Root modules**: for side-effect imports that must happen before steps, put them in `roots.support` (or `roots.hooks`) so the CLI/loader imports them before `roots.steps`.

```ts title="autometa.config.ts (side-effect module)"
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    roots: {
      support: ["./src/support/setup.ts"],
      steps: ["./src/steps", "./src/step-definitions.ts"],
    },
  },
});
```
