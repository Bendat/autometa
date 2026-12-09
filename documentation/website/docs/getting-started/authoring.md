---
sidebar_position: 4
---

# Authoring executors & steps

<!-- cSpell:disable -->
Autometa scenarios run through a single executor surface that you shape inside your step bundle. The examples in `/examples/*-functions` and `/examples/*-decorators` all follow the same recipe:

1. Build a `CucumberRunner` instance that knows about your world, app composition root, assertion plugins, and parameter types.
2. Export the resulting `stepsEnvironment` so runners (and the CLI) can discover your Given/When/Then functions or decorator metadata.
3. Run those steps either through Jest, Vitest, or Playwright—or call the `autometa run` command directly.

## Configure the Autometa executor

```ts title="src/step-definitions.ts"
import { CucumberRunner } from "@autometa/core/runner";
import { brewBuddyWorldDefaults } from "./world";
import { CompositionRoot } from "./composition/brew-buddy-app";
import { brewBuddyPlugins } from "./utils/assertions";
import { brewBuddyParameterTypes } from "./support/parameter-types";

const runner = CucumberRunner.builder()
  .expressionMap<BrewBuddyExpressionTypes>() // optional strongly-typed cucumber expressions
  .withWorld(brewBuddyWorldDefaults) // supplies initial world state per scenario
  .app(CompositionRoot) // wires your composition root or app container
  .assertionPlugins(brewBuddyPlugins) // extends ensure(...)
  .parameterTypes(brewBuddyParameterTypes); // registers custom cucumber expressions

export const stepsEnvironment = runner.steps();
```

Every builder call is optional, but the combo above gives you the same ergonomics seen in the Brew Buddy examples:

- `expressionMap` narrows `{string}` expression captures with your own union types.
- `withWorld` passes a factory that produces scenario-scoped world objects.
- `app(...)` points to an `App.compositionRoot(...)` definition so each world has an `app` facade with memoized clients and services.
- `assertionPlugins` extends the `ensure(...)` chain with domain-specific helpers.
- `parameterTypes` registers the custom cucumber parameters you defined next to your steps.

Once you export `stepsEnvironment`, runners can destructure `Given`, `When`, `Then`, hook helpers, and `ensure`. Decorator-based projects also call `runner.bindingsTS()` to grab the decorator-aware `@Binding`, `@Injectable`, `@Inject`, etc.

```ts title="src/step-definitions.ts"
export const stepsEnvironment = runner.steps();

export const { Given, When, Then, ensure } = stepsEnvironment;
```

## Run features with `autometa run`

The CLI lives in `@autometa/cli` and automatically chooses the best execution mode:

- If your project has Vitest or Jest configured, `autometa run` defers to that runner so you keep watch mode, snapshots, and familiar reporters.
- If no native runner is detected, the CLI falls back to the standalone runtime. It still respects `autometa.config.ts`, parameter types, and your step bundle.

Common commands:

```bash
pnpm autometa run                     # run everything listed under roots.features
pnpm autometa run "features/**/*.feature"   # limit to specific globs
pnpm autometa run --dry-run           # resolve steps (reports undefined/ambiguous) without executing
pnpm autometa run --tags "@smoke"     # run only scenarios matching a tag expression
pnpm autometa run --watch             # watch mode (Vitest/Jest only)
pnpm autometa run --standalone        # force the built-in runtime
```

Pass `-c autometa.jest.config.ts` (or similar) if you keep multiple executor configs per runner; the Jest, Vitest or Playwright process the CLI starts uses the same file. Otherwise the CLI loads the nearest `autometa.config.ts` it finds searching upward from the current directory (it also accepts `autometa.<name>.config.*` variants), so you can run it from any subfolder.
The folder holding the config is the project root: the paths in `roots` resolve against it, not against the folder you ran the command from.

```bash
cd src/features/orders
pnpm autometa run                          # finds ../../../autometa.config.ts, features and steps relative to it
pnpm autometa run -c autometa.jest.config.ts   # a named config, relative to the folder you run from
```

If the config has a misspelt key (`loging` instead of `logging`), the run stops with `AM1004` and a "did you mean" hint instead of ignoring it; see [Unknown config keys](../reference/cli.md#unknown-config-keys-am1004).

### Choose scenarios with tags and check steps with a dry run

Tag your scenarios in Gherkin, then pick which ones run per invocation without touching the config:

```gherkin title="features/orders.feature"
@orders
Feature: Ordering coffee

  @smoke
  Scenario: Order a single espresso
    When I order 1 espresso
    Then the order total is 2.50 EUR

  @slow
  Scenario: Order a round for the whole office
    When I order 12 flat whites
    Then the order total is 42.00 EUR
```

```bash
pnpm autometa run --tags @smoke                    # only "Order a single espresso"
pnpm autometa run --tags "@orders and not @slow"   # feature tags are inherited by scenarios
AUTOMETA_TAGS=@smoke pnpm autometa run             # same as --tags, handy in CI
```

`--tags` replaces `test.tagFilter` from `autometa.config.ts` for that run. Before you run a new or edited feature, `pnpm autometa run --dry-run` checks that every step matches exactly one step definition. It runs no steps or hooks, prints each undefined or ambiguous step with its `file:line` and the closest matching definitions, and exits with code 1 if it finds any.

See [Tag filtering](../reference/cli.md#tag-filtering) and [Dry run](../reference/cli.md#dry-run) in the CLI reference for the full syntax, precedence rules and sample output.

### Mode tags, and the deprecated `@failing` and `@fails`

A few tags change how a scenario is registered with the test runner rather than whether it is selected: `@concurrent` and `@sequential` choose the execution mode, and `@failing` (alias `@fails`) inverts the result.

:::warning Deprecated: `@failing` and `@fails`
`@failing` and `@fails` are deprecated and will be removed in a future major release. A scenario carrying either tag passes when it fails, so a broken scenario looks green and a real regression can hide behind it. Behaviour is unchanged for now: the tags still work, and the first use of each tag in a run prints one warning that names the feature file, feature and scenario.
:::

The warning is a Node `DeprecationWarning`, emitted once per tag per process (not once per scenario), with the code `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`:

```text
(node:4242) [AUTOMETA_DEPRECATED_TAG_FAILING] DeprecationWarning: The @failing tag is deprecated and will be removed in a future major release. It reports a failing scenario as passed. First used by scenario "Declined card" in feature "Payments" (features/payments.feature). Exclude known failures with a tag filter such as "not @known-failure" (--tags or test.tagFilter), or mark the scenario unfinished with a Pending(...) step.
```

Pick the replacement that matches why the scenario fails today.

**The failure is known and you want it out of the run.** Give the scenario an ordinary tag and exclude it with the tag filter, so it is reported as skipped instead of passed:

```gherkin
# Before
@failing
Scenario: Declined card shows an error
  When I pay with a card that is declined
  Then I see "Your card was declined"

# After
@known-failure
Scenario: Declined card shows an error
  When I pay with a card that is declined
  Then I see "Your card was declined"
```

```ts
// autometa.config.ts
import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    test: { tagFilter: "not @known-failure" },
  },
});
```

Run the excluded scenarios on demand with `autometa run --tags @known-failure`. `--tags` replaces `test.tagFilter` for that run (see above).

**The scenario is not finished.** Use a `Pending(...)` step. The scenario is reported as `pending` in its events and in the Messages stream, and as skipped, with the reason, in the standalone runtime and under Vitest and Playwright; it is never `failed` and never `passed` (Jest cannot skip a running test and shows it as passed):

```ts
import { Pending } from "@autometa/executor";

Given("the payment provider is stubbed", Pending("stub not written yet"));
```

`ToDo` is an alias of `Pending`. See [Pending steps](../reference/events.md) for how pending scenarios are reported.

The standalone runtime (`autometa run --standalone`) prints such a scenario with `○` and the reason under it, and counts it under `Skipped`, not `Passed`. The same goes for every other way a scenario ends pending: `skip(reason)` in a suite-tree step and a node whose `requires` the profile does not meet. A run with only passed and skipped scenarios exits `0`.

```text
Feature: Payments
  ○ Scenario: Pay by card (0.61 ms)
    Reason: stub not written yet
Environment: default | Total: 1 | Skipped: 1 | Duration: 8 ms
```

The `Pending:` count in that summary is for scenarios the run never started: a scenario declared pending in its scope (the `pending` option of the scopes API), and every scenario of a [dry run](../reference/cli.md#dry-run).

### When two step definitions match the same text

A normal run uses the **first** matching definition. The candidates are tried in this order:

1. With `stepScoping: "scoped"`, definitions from a more specific scope come first: module-level definitions (deeper module paths before shallower ones), then group-level definitions, then root definitions.
2. Between definitions of the same scope, the one **registered first** wins. Registration order is the order in which the step files are loaded, then the order of the calls inside each file. It never depends on how many other steps are registered, so adding a step elsewhere cannot change which definition wins.

```ts
// steps/orders.steps.ts (registered first)
Given("I order {int} flat whites", (count: number) => { /* runs */ });

// steps/office.steps.ts (registered second)
Given("I order {int} {word}", (count: number, drink: string) => { /* never runs for flat whites */ });
```

Both definitions match `Given I order 12 flat whites` at the same rank, so the first one runs, whether it is the 2nd or the 12th definition in the project. Use `pnpm autometa run --dry-run` to list every such overlap as an ambiguous step.

### Using ensure from bindings

Decorator projects can destructure `ensure` directly from the bindings surface:

```ts
import "reflect-metadata";
import { CucumberRunner } from "@autometa/core/runner";

const runner = CucumberRunner.builder();
const { Binding, Given, ensure, Injectable, Inject, LazyInject } = runner.bindingsTS();

@Binding()
export class MenuSteps {
  @Given("I have brewed a {word}")
  brewed(type: string) {
    ensure.value(type).is.oneOf(["lager", "ale", "stout"]);
  }
}
```
Note: bindings require `reflect-metadata` to be imported once in your project.

## Step authoring strategies

Autometa supports two complementary approaches. You can even mix them within the same project when migrating.

### Top-level function steps

Function-based projects (see `/examples/vitest-functions`) destructure the DSL directly:

```ts
import { Given, When, Then, ensure } from "../step-definitions";

When("I request the menu listing", async (world) => {
  await performRequest(world, "get", "/menu");
  world.app.memory.rememberMenuSnapshot(extractMenuItems(world));
});

Then("the menu should include the default drinks", (world) => {
  const snapshot = world.runtime.requireTable("horizontal");
  // world is always the last argument
});
```

Key facts:

- Function steps register immediately when the module is imported (that’s why `roots.steps` must point at your step bundle).
- Arguments arrive in the order defined by your cucumber expression, followed by an optional `StepRuntimeHelpers` instance, and finally the `world`.
- Use arrow functions when you prefer explicit parameters.
- Use the `function` keyword if you want `this` bound to the world (see [function vs arrow](#choosing-function-vs-arrow-syntax)).

### Decorator-based steps

Decorator projects (see `/examples/vitest-decorators`) build classes that encapsulate steps and dependencies:

```ts
import { Binding, Given, When, Then, Inject, WORLD_TOKEN } from "../step-definitions";

@Binding()
export class MenuSteps {
  constructor(@Inject(WORLD_TOKEN) private readonly world: BrewBuddyWorld) {}

  @When("I request the menu listing")
  async requestMenuListing(): Promise<void> {
    await performRequest(this.world, "get", "/menu");
  }
}
```

`runner.bindingsTS()` exposes `@Binding`, `@Given`, `@When`, `@Then`, `@Injectable`, `@Inject`, and `@LazyInject`. Decorators are great when you want to co-locate helpers, share state through class fields, or lean on the decorator-friendly DI container.

Decorator steps are collected via metadata, so the main difference is *where registration happens*: you decorate classes/methods, then the runner discovers those bindings when it builds the environment.

## Detailed step inputs (tables, docstrings, runtime metadata)

Autometa provides **runtime helpers** that expose tables, docstrings, and step metadata. These helpers are per-step and read-only; they are re-bound on each step execution.

### Step runtime helpers (`StepRuntimeHelpers`)

Access runtime helpers through `world.runtime`:

```ts title="src/steps/flight.steps.ts"
import { Given } from "../step-definitions";

Given("the flight is ready to board", (world) => {
  if (world.runtime.hasDocstring) {
    world.state.note = world.runtime.consumeDocstring();
  }
});
```

`world.runtime` is a non-enumerable, per-step view that is attached on demand. This is the recommended approach as it keeps your step signatures clean and doesn't require importing the `StepRuntimeHelpers` type.

When you have expression arguments, they come before the world:

```ts title="src/steps/flight.steps.ts"
import { When } from "../step-definitions";

When("the flight has {int} passengers", (count: number, world) => {
  world.state.passengerCount = count;
  world.state.sourceLine = world.runtime.currentStep?.step?.source?.line ?? null;
});
```

Avoid storing `world.runtime` outside the step or hook that receives it. In hooks, `runtime.currentStep` may be `undefined` (there is no step yet).

### Docstrings

Docstrings are attached to a step in Gherkin using triple quotes:

```gherkin
Given the manifest is recorded
  """
  flight: SP-102
  captain: Aster
  """
```

Access them via `getDocstring()` or `consumeDocstring()`:

```ts title="src/steps/manifest.steps.ts"
import { Given } from "../step-definitions";

Given("the manifest is recorded", (world) => {
  const raw = world.runtime.getDocstring();
  if (!raw) return;
  world.state.manifest = raw.trim().split("\n");
});
```

`consumeDocstring()` clears the docstring so downstream steps do not accidentally reuse it.

#### Docstring media types (text block types)

Gherkin docstrings can declare a media type (sometimes called a “docstring content type” or “text block type”) immediately after the opening delimiter:

```gherkin
Given the request payload is defined
  \"\"\"json
  { \"priority\": \"high\", \"route\": \"orbital\" }
  \"\"\"
```

Autometa preserves that media type and exposes it via `runtime.getDocstringMediaType()` / `runtime.getDocstringInfo()`.

If you register docstring transformers, you can also parse docstrings automatically based on that media type:

```ts title="src/step-definitions.ts"
import { configureStepDocstrings } from "@autometa/runner";

configureStepDocstrings({
  transformers: {
    json: (raw) => JSON.parse(raw),
    "application/json": (raw) => JSON.parse(raw),
  },
});
```

```ts title="src/steps/payload.steps.ts"
import { Given } from "../step-definitions";

Given("the request payload is defined", (world) => {
  world.state.payload = world.runtime.consumeDocstringTransformed();
});
```

If you want to parse structured payloads, do it explicitly:

```gherkin
Given the payload is prepared
  """
  { "priority": "high", "route": "orbital" }
  """
```

```ts title="src/steps/payload.steps.ts"
import { Given } from "../step-definitions";

Given("the payload is prepared", (world) => {
  const raw = world.runtime.consumeDocstring();
  world.state.payload = raw ? JSON.parse(raw) : null;
});
```

### Data tables

Tables are attached to steps directly under the step text:

```gherkin
When the crew roster is loaded
  | name  | role    |
  | Ada   | pilot   |
  | Quinn | ops     |
```

The simplest read is a `DataTable`, a grid of strings with
cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()` plus Cucumber-JVM's `row`, `column`,
`cell`, `subTable`, `height`, `width`, `isEmpty` and `hashesBy`:

```ts title="src/steps/crew.steps.ts"
import { When } from "../step-definitions";

When("the crew roster is loaded", (world) => {
  const crew = world.runtime.requireDataTable().hashes(); // [{ name: "Ada", role: "pilot" }, ...]
  world.state.crew = crew;
});
```

[Data tables](../reference/data-tables.md) documents every accessor with examples, vertical tables
(`requireDataTable({ transpose: true })`), `hashesBy`, and the `toMatchTable` matchers. The table shapes below also
work; the `matrix` shape and `getCell` are deprecated in favour of `hashesBy`.

The older table shapes read the same table with coercion and shape-specific methods:

```ts title="src/steps/crew.steps.ts"
import { When, ensure } from "../step-definitions";

When("the crew roster is loaded", (world) => {
  const table = world.runtime.requireTable("horizontal");
  const crew = table.records<{ name: unknown; role: unknown }>();

  // Validate required fields concisely.
  ensure(crew)
    .pluck("name", { label: "Crew name should be a string." })
    .each((name) => name.toBeTypeOf("string"));

  world.state.crew = crew;
});
```

Available table shapes:

- `horizontal`: first row is headers (`table.records()` returns objects).
- `vertical`: first column is headers (`table.records()` returns objects by row).
- `matrix`: full grid, with row/column headers.
- `headerless`: raw rows with no implicit headers.

Use `getTable(...)` to read without clearing, `consumeTable(...)` to clear after reading, and `requireTable(...)` to throw if no table is attached.

Vertical tables treat the first column as headers:

```gherkin
Then the environment is configured
  | key       | value |
  | region    | us-east |
  | retries   | 3 |
```

```ts title="src/steps/env.steps.ts"
import { Then } from "../step-definitions";

Then("the environment is configured", (world) => {
  const table = world.runtime.requireTable("vertical");
  world.state.env = table.getRecord(0);
});
```

Headerless tables return raw rows with optional coercion:

```gherkin
And the boarding zones are set
  | A |
  | B |
  | C |
```

```ts title="src/steps/boarding.steps.ts"
import { And } from "../step-definitions";

And("the boarding zones are set", (world) => {
  const table = world.runtime.requireTable("headerless");
  world.state.zones = table.rows().map((row) => row[0]);
});
```

Matrix tables allow both row and column headers. They are deprecated: `requireDataTable().hashesBy()` reads the same grid (`hashesBy()["2"]?.["B"]`).

```gherkin
When the bay occupancy grid is updated
  | bay | A | B | C |
  | 1   | 1 | 0 | 0 |
  | 2   | 0 | 1 | 1 |
```

```ts title="src/steps/bay.steps.ts"
import { When } from "../step-definitions";

When("the bay occupancy grid is updated", (world) => {
  const table = world.runtime.requireTable("matrix");
  world.state.occupancy = table.getCell("2", "B");
});
```

Table coercion defaults to:

- `horizontal`, `vertical`, `matrix`: coerce primitives by default
- `headerless`: do not coerce by default

Override per-call as needed:

```ts title="src/steps/crew.steps.ts"
const table = world.runtime.requireTable("horizontal", {
  coerce: false,
  transformers: {
    age: (value) => Number.parseInt(value, 10),
  },
});
```

### A table and a doc string on one step

A step can carry both a data table and a doc string. Gherkin 42 accepts them in either order, and Autometa
exposes both on the same step: `requireDataTable()` reads the table and `getDocstring()` reads the text. Reading
one does not clear the other, and neither one reaches the next step.

```gherkin
When I place these orders with a note
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    | 1     |
  """json
  { "note": "no sugar", "pickup": "counter" }
  """
```

```ts title="src/steps/orders.steps.ts"
import { When } from "../step-definitions";

When("I place these orders with a note", async (world) => {
  const orders = world.runtime.requireDataTable().hashes();
  const note = JSON.parse(world.runtime.getDocstring() ?? "{}");
  // world.runtime.getDocstringMediaType() is "json"
  for (const order of orders) {
    await world.app.orders.place({ ...order, shots: Number(order.shots), note });
  }
});
```

Scenario outlines replace `<placeholders>` in the table cells and in the doc string. The example runs:
`examples/vitest-functions/features/tables/table-and-docstring.feature`. Autometa's own writer
(`simpleToGherkin`) always puts the doc string before the table.

### Declared tables and doc strings

When a step knows the shape of its table or doc string, it can declare it in its options. Autometa reads the table
before the handler runs, converts each cell with a parameter type and types `world.table`; a table that does not fit
fails the step with an error that names the cell. `tableOf` and `docStringOf` come from the same environment as
`Given`, `When` and `Then`.

```gherkin
When I place these orders
  | drink      | size | shots |
  | Flat White | M    | 2     |
  | Latte      | L    |       |
```

```ts title="src/steps/orders.steps.ts"
import { When, tableOf } from "../step-definitions";

When(
  "I place these orders",
  async (world) => {
    for (const order of world.table.hashes()) {
      // { drink: string; size: string; shots: number | undefined }
      await world.app.orders.place(order);
    }
  },
  {
    table: tableOf({
      drink: "string",
      size: "word",
      shots: { type: "int", optional: true }, // an empty cell is undefined, not NaN
    }),
  }
);
```

A vertical table is read with `transpose: true`, a doc string as parsed JSON with `docStringOf.json(Schema)`, and a
whole table as one value with `defineTableType`:

```ts
When(
  "I place an order for {string}",
  async (drink, world) => {
    const { size, shots } = world.table.hashes()[0]; // size: string, shots: number
    await world.app.orders.place({ drink, size, shots, note: world.docString.value });
  },
  {
    table: tableOf({ size: "word", shots: "int" }),
    transpose: true,
    docString: docStringOf.json(NoteSchema), // any Standard Schema
  }
);
```

Headers match a column as written or in camelCase (`Reports To` reads as `reportsTo`); a column the step did not declare
is an error with a did-you-mean, and a cell that is empty in a required typed column fails the step. A step that declares
nothing keeps using `world.runtime`, as above. The full reference, with parameter types in cells, `tableOf.schema`,
registered types and every error code, is in [Data tables](../reference/data-tables.md#typed-tables-declare-the-table-in-the-steps-options)
and [Step runtime](../reference/step-runtime.md#declared-doc-strings-docstringof).

### Comments in descriptions

The free text under `Feature:`, `Rule:`, `Background:`, `Scenario:`, `Scenario Outline:` and `Examples:` may
contain `#` comment lines. They are left out of the description and still listed in the feature's `comments`
with their line numbers.

```gherkin
Feature: Ordering coffee
  Orders are placed at the counter.
  # TODO: add the delivery wording once it is agreed
  Payment happens at pickup.
```

The description reads "Orders are placed at the counter." and "Payment happens at pickup."

#### Table transformers

Table transformers let you transform *individual cells* as the table is read.

- They run **before** primitive coercion.
- They are keyed differently depending on the table shape:
  - `horizontal` / `vertical`: keyed by **header name** (string)
  - `headerless`: keyed by **column index** (0-based number)
  - `matrix`: keyed by row (`rows`), column (`columns`), or specific coordinates (`cells`)

Transformers receive `(value, context)`, where `context` includes the table shape, the cell coordinates, and (when available) the header names.

For complete examples (including matrix precedence rules and the full `CellContext` shape), see [Reference → Step runtime helpers](../reference/step-runtime#table-transformers).
That reference section also includes class-based options provider patterns (including a static getter convention like `InventoryRow.table`).

### Step metadata and pickle context

Autometa attaches step metadata to the runtime so you can inspect file/line information and scenario context:

```ts title="src/steps/telemetry.steps.ts"
import { Then } from "../step-definitions";

Then("the telemetry is logged", (world) => {
  const metadata = world.runtime.currentStep;
  const source = metadata?.step?.source;
  if (source?.file && source?.line) {
    world.state.lastSeenAt = `${source.file}:${source.line}`;
  }
});
```

`world.runtime.currentStep` (also available via `world.runtime.getStepMetadata()`) contains:

- `feature`, `scenario`, `outline`, `example`, `step`, `definition`
- `source` refs with `file`, `line`, and `column` when available
- the resolved step keyword/expression for the step definition that matched

For a full view of compiled scenarios (including background steps), Autometa generates **pickles**. The `@autometa/gherkin` package exposes `SimplePickle` structures that include `feature`, `scenario`, and `steps` with location metadata:

```ts title="Pickle shape (simplified)"
export interface SimplePickle {
  id: string;
  name: string;
  uri?: string;
  tags: string[];
  feature: SimplePickleFeatureRef;
  scenario: SimplePickleScenarioRef;
  rule?: SimplePickleRuleRef;
  steps: SimplePickleStep[];
}
```

Pickle step entries include line/column data, docstrings, and tables, so you can build reporters or diagnostics that link directly back to the Gherkin file.

`generatePickles(feature)` makes one pickle per scenario and one per `Examples` row of a Scenario Outline, whether the outline sits directly under the `Feature:` or inside a `Rule:`. A pickle's `tags` are the feature, rule, scenario or outline, and `Examples` tags, in that order, without repeats:

```ts title="Pickles from an outline inside a Rule"
import { generatePickles, parseGherkin } from "@autometa/gherkin";

const feature = parseGherkin(`@shop
Feature: Ordering drinks
  @weekday
  Rule: Weekday prices
    @sizes
    Scenario Outline: Pricing a <size> drink
      When a customer orders a <size> latte
      @small
      Examples:
        | size  |
        | small |
        | tiny  |
`);

generatePickles(feature).map((pickle) => [pickle.name, pickle.tags]);
// [
//   ["Pricing a small drink", ["@shop", "@weekday", "@sizes", "@small"]],
//   ["Pricing a tiny drink",  ["@shop", "@weekday", "@sizes", "@small"]],
// ]
```

For full runtime helper APIs and pickle structures, see [Reference → Step runtime helpers](../reference/step-runtime).

## Dependency injection: composition root vs decorators

Autometa offers two DI layers and you can mix them:

| Approach | Where it lives | When to use |
| --- | --- | --- |
| **Composition root** (`App.compositionRoot`) | `src/composition/*` (see Brew Buddy) | Preferred for wiring services, HTTP clients, repositories, and other long-lived dependencies. Works in both function and decorator projects. |
| **Decorator DI** (`@Injectable`, `@Inject`, `@Binding`) | Step classes and helper services | Great for per-step dependencies, lazy world access via tokens, or when you want DI without defining a separate composition file. |

A composition root example:

```ts
import { App, WORLD_TOKEN } from "@autometa/runner";
import { Scope } from "@autometa/injection";

export const CompositionRoot = App.compositionRoot(BrewBuddyClient, {
  deps: [HTTP_CLIENT, BrewBuddyMemoryService],
  setup: (compose) => {
    compose.registerClass(BrewBuddyMemoryService, { scope: Scope.SCENARIO });
  },
  inject: {
    world: { token: WORLD_TOKEN },
  },
});
```

Decorator DI example:

```ts
@Injectable()
export class OrderBuilder {
  constructor(@Inject(WORLD_TOKEN) private readonly world: BrewBuddyWorld) {}
}
```

Use whichever keeps your project maintainable—composition roots for infrastructure, decorators for tactical helpers.

## World and app surfaces

- **World** (`world.ts`) holds scenario-scoped data, runtime helpers, aliases, and measurement metrics. Fields listed under `WORLD_INHERIT_KEYS` get copied across nested scopes.
- **App** is the instance returned by `App.compositionRoot` and is attached to `world.app`. It typically exposes HTTP clients, memory stores, stream managers, and other test doubles.

Ensure your world export is a function or object factory passed into `.withWorld(...)`, and keep DTO builders/assertions on the world or app to avoid refetching them every step.

### Parent worlds and inheritance

If you register feature/rule/scenario-outline hooks, Autometa can create worlds for those scopes and pass them as `context.parent` when creating nested worlds.

- Use `WORLD_INHERIT_KEYS` to copy specific parent values into the child world.
- A non-enumerable `world.ancestors` array is also attached (nearest parent first) for debugging or advanced use cases.

For debugging, `JSON.stringify(world)` is safe: Autometa defines a `toJSON()` serializer that avoids circular references (for example, when `world.app` holds services that reference the world).

## Parameters & custom expressions

Register advanced cucumber parameters by exporting a `ParameterTypeDefinition[]` next to your steps and passing it to `.parameterTypes(...)`:

```ts
import type { ParameterTypeDefinition } from "@autometa/cucumber-expressions";
import type { BrewBuddyWorld } from "../world";

export const brewBuddyParameterTypes: ParameterTypeDefinition<BrewBuddyWorld>[] = [
  {
    name: "menuRegion",
    pattern: /northwest|southwest|midwest/i,
    transform: (value) => normalizeRegion(String(value)),
  },
  {
    name: "menuSeasonal",
    pattern: /(true|false)/i,
    transform: (value) => /^true$/i.test(String(value)),
  },
];
```

Inside a transform you can read `context.world` to store derived state (see `examples/*/support/parameter-types.ts`).

## Choosing `function` vs arrow syntax

The runner binds `this` to the current world **only** for classic `function` declarations. Arrow functions preserve the lexical `this` (usually `undefined`) but keep the signature short.

| Syntax | How to access the world | When to use |
| --- | --- | --- |
| `function step(arg1) { /* use this */ }` | `this` is the world, and the last argument is still provided if you declare it. | When migrating legacy CucumberJS steps or whenever you prefer `this` for ergonomics. |
| `(arg1, world) => { ... }` | World is the last argument. `this` is untouched. | When you want explicit TypeScript types on the world parameter or prefer arrow functions. |

---

With these building blocks you can configure the executor, run it with `autometa run`, and choose the authoring style (functions or decorators) that best fits your team.

<!-- cSpell:enable -->
