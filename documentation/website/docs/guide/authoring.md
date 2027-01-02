---
title: "Authoring steps, hooks and the world"
sidebar_label: "Authoring steps, hooks and the world"
description: "What a step receives, how hooks and tags work, and how to use tables, doc strings and the world."
slug: /guide/authoring
---

# Authoring steps, hooks and the world

<!-- cSpell:disable -->
Autometa scenarios run through the **suite tree** you write. The root, its groups and its modules each declare the steps and hooks that belong to them, and the runner (Jest, Vitest, Playwright or the built-in runtime) executes the scenarios against them. This page is about what you write on those nodes. The recipe is:

1. Make the root with `defineSuite`, and groups and modules with `.group(...)` and `.module(...)`. Each node declares what it owns: parameter types, matchers, state, fixtures, environment variables.
2. Register steps and hooks on the node they belong to, with the `Given`, `When`, `Then` and hook functions you destructured from it.
3. List the node files and step files under `roots.steps` in `autometa.config.ts`, and run through Jest, Vitest or Playwright, or with the `autometa run` command.

[The café](./part-1/the-cafe.md) builds a project this way, and [Write a project as a suite tree](./suite-tree.md) is the full guide to fixtures, state, environment variables and step packs. Nothing here needs a builder, a world factory or a decorator.

## What a step receives

```ts title="src/suite.ts"
import { defineParameterType, defineSuite } from "@autometa/autometa";

const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

export const root = defineSuite({ parameterTypes: [drink] });
export const { Given, When, Then, Before, After } = root;

When("a customer orders {int} {drink}", async (quantity: number, name: string, { log, ensure }) => {
  log(`ordering ${quantity} ${name}`);
  ensure(quantity > 0).toBe(true);
});
```

- The handler gets **the expression's parameters in order, then the world**. `{int}` becomes `quantity`, `{drink}` becomes `name`, and the world is last.
- The world holds `ensure`, `is`, `log`, `attach`, `skip`, `signal`, `cleanup`, `feature`, `scenario`, `step`, `table` and `docString` (typed by what the step declares) and, on a node that declares them, `state`, `env`, `app` and the package fixtures. The full table is [What a step's world holds](./suite-tree.md#what-a-steps-world-holds).
- A step registers when its file is imported, which is why the file has to be listed under `roots.steps`.
- A step on a node is visible to the features of that node and the nodes below it. The nearest node wins when two have the same text.
- A step is `Given`, `When` or `Then`. Gherkin's `And` and `But` take the keyword of the step before them.

A step takes options between the expression and the handler:

```ts
When("the order is sent", { timeout: 5000 }, async () => {
  /* ... */
});
```

`timeout` is the step's own timeout, in milliseconds or as a duration string (`'30s'`). A step also takes `table`, `transpose` and `docString`, which declare what the feature writes under it. A step takes no `tags`: to have a step only in some scenarios, put it on the group or module whose features use it. A hook takes `tags` and `order` (`Before({ tags: "@cafe and not @closed", order: 10 }, ...)`). A key an options object does not have (`{ timout: 5000 }`) is refused when the file loads, with the nearest option in the message ([AM2502](../reference/technical/error-codes.md#am2502)). The [reference](../reference/api/suite-tree-api.md#steps) lists the options.

### Hooks

`Before`, `After`, `BeforeStep` and `AfterStep` run around each scenario and step, and `BeforeFeature` and `AfterFeature` around a feature file, and `BeforeRule` and `AfterRule` around each `Rule:` in it. `BeforeAll` and `AfterAll` run once per worker (one test file on Vitest and Jest, the worker process on Playwright; [Which scope on which host](./suite-tree.md#which-scope-on-which-host)), and `BeforeRun` and `AfterRun` once per run (everything one command runs, so on the standalone runtime only: Vitest, Jest and Playwright refuse them with [AM2534](../reference/technical/error-codes.md#am2534), and `BeforeAll` and `AfterAll` are what to write there). A hook on a node runs for that node's features and the nodes below it. `Before` hooks run lowest `order` first (the default is `5`), and on equal `order` the root's run before a group's, and a group's before a module's. `After` hooks run the other way round: highest `order` first, and on equal `order` a module's before its group's, and a group's before the root's. `order` applies across nodes, so a group's `Before({ order: 1 }, ...)` runs before the root's default-order `Before`. [Monorepos](../how-to/project/monorepos.md#2-isolate-state-and-fixtures-with-group) works through an example.

A node's file destructures the hooks its step files use (`export const { Given, Before, After } = counter;`), and a step file imports them through the alias:

```ts title="src/groups/counter/counter.steps.ts"
import { Before, After } from "#groups/counter";

Before(({ state }) => {
  state.customer = "a walk-in customer";      // every scenario of the group starts like this
});

After(({ cleanup }) => {
  cleanup.add("close the tab", () => { /* runs after every After hook */ });
});
```

[Hooks and lifecycle](../concepts/lifecycle-and-scopes.md) describes the order in full.

### Choosing `function` vs arrow syntax

The world is the last argument either way, and `this` is the world inside a classic `function`. Arrow functions leave `this` alone.

| Syntax | How to access the world | When to use |
| --- | --- | --- |
| `function (arg1) { /* use this */ }` | `this` is the world, and the last argument is still provided if you declare it. | When you prefer `this`, or you are moving over legacy CucumberJS steps. |
| `(arg1, world) => { ... }` | World is the last argument. `this` is untouched. | When you want explicit TypeScript types on the world parameter, or you destructure it as in the examples. |

:::note Decorator-style steps
Class and decorator steps are not part of core. A first-party decorator package is planned as a separate package, after the foundation described here.
:::

## Run features with `autometa run`

The CLI lives in `@autometa/cli` and automatically chooses the best execution mode:

- If the config names a host with `runner` (`"vitest"`, `"jest"` or `"playwright"`), `autometa run` hands the run to that host, so you keep its watch mode, snapshots, and familiar reporters.
- If the config has no `runner`, or `runner: "standalone"`, `autometa run` runs the built-in runtime. It still respects `autometa.config.ts`, parameter types, and your step bundle. The CLI does not look at other files to choose a host: a `vitest.config.ts` beside a config with no `runner` does not start Vitest ([Runner detection and modes](../reference/technical/cli.md#runner-detection-and-modes)).

Common commands:

```bash
pnpm autometa run                     # run everything listed under roots.features
pnpm autometa run "features/**/*.feature"   # limit to specific globs
pnpm autometa run --dry-run           # resolve steps (reports undefined/ambiguous) without executing
pnpm autometa run --tags "@smoke"     # run only scenarios matching a tag expression
pnpm autometa run --watch             # rerun on save (the built-in runtime reruns the features a saved file reaches)
pnpm autometa run --standalone        # force the built-in runtime
```

Pass `-c autometa.jest.config.ts` (or similar) if you keep multiple executor configs per runner; the Jest, Vitest or Playwright process the CLI starts uses the same file. Otherwise the CLI loads the nearest `autometa.config.ts` it finds searching upward from the current directory (it also accepts `autometa.<name>.config.*` variants), so you can run it from any subfolder.
The folder holding the config is the project root: the paths in `roots` resolve against it, not against the folder you ran the command from.

```bash
cd src/features/orders
pnpm autometa run                          # finds ../../../autometa.config.ts, features and steps relative to it
pnpm autometa run -c autometa.jest.config.ts   # a named config, relative to the folder you run from
```

If the config has a misspelt key (`loging` instead of `logging`), the run stops with `AM1004` and a "did you mean" hint instead of ignoring it; see [Unknown config keys](../reference/technical/cli.md#unknown-config-keys-am1004).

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

`--tags` replaces `test.tagFilter` from `autometa.config.ts` for that run. To keep a scenario out of every run, whatever `--tags` selects, name its tag in `test.exclude` (`test: { exclude: "@wip" }`) and drop it for one run with `--no-exclude`: see [Choose and exclude scenarios with tags](../how-to/running/tag-filters.md). Before you run a new or edited feature, `pnpm autometa run --dry-run` checks that every step matches exactly one step definition. It runs no steps or hooks, prints each undefined or ambiguous step with its `file:line` and the closest matching definitions, and exits with code 1 if it finds any.

See [Tag filtering](../reference/technical/cli.md#tag-filtering) and [Dry run](../reference/technical/cli.md#dry-run) in the CLI reference for the full syntax, precedence rules and sample output.


### Mode tags

A few tags change how a scenario is registered with the test runner rather than whether it is selected: `@concurrent` and `@sequential` choose the execution mode.

`@serial` is for the standalone runtime when a run has workers: a feature file with the tag runs last, alone (see [Run feature files in parallel](../how-to/running/parallel-feature-files.md)). `@perf` and `@perf:weight=<number>` put a scenario in the load of `autometa perf` (see [Run your suite as a load test](../how-to/running/run-a-load-test.md)); a plain run treats the scenario as any other. `autometa verify` warns about any other `@perf:` tag with [`AM1028`](../reference/technical/error-codes.md#am1028). [Reserved tags](../reference/technical/cli.md#reserved-tags) lists every tag that means something.

`@failing` and `@fails` are plain tags since 1.0. Before 1.0 they inverted the result, so a scenario that failed passed and a broken scenario looked green. Now a scenario that carries one runs and reports what it does, the same as any other scenario. The replacement is a [quarantine entry](../reference/technical/quarantine.md), which names the scenario with a reason, an owner and the day it began.

`autometa verify` and the [preflight](../reference/technical/cli.md#the-preflight) of `autometa run` warn about every leftover tag, with the code [`AM2402`](../reference/technical/error-codes.md#am2402), and show the quarantine entry to write instead. The warning names the tag, where it is, and the entry:

```text
AM2402 warning: The @failing tag on Scenario "Declined card" does nothing since 1.0. The scenario runs and reports what it does, and a failure is reported as a failure.
    Remove the tag. To carry a known failure, quarantine the scenario in autometa.quarantine.json with a reason and an owner. Add this entry:
    {"feature":"features/payments.feature","scenario":"Declined card","reason":"why it fails","owner":"who fixes it","since":"YYYY-MM-DD"}  (features/payments.feature:5)
```

Pick the replacement that matches why the scenario fails today.

**The failure is known and someone is fixing it.** Quarantine the scenario. The [quarantine file](../reference/technical/quarantine.md) lists it with a reason, an owner and the day it began, and an entry can expire so it cannot be forgotten:

```json title="autometa.quarantine.json"
{
  "version": 1,
  "entries": [
    {
      "feature": "features/payments.feature",
      "scenario": "Declined card shows an error",
      "reason": "The payment provider answers 500 for declined cards",
      "owner": "payments-team",
      "since": "2026-12-13",
      "expires": "2027-01-31"
    }
  ]
}
```

Pick the replacement that matches why the scenario fails today.

**The failure is known and you want it out of the run altogether.** Give the scenario an ordinary tag and leave it out with the tag filter, so it does not run instead of passing. The standalone runtime counts it as not selected, and Vitest, Jest and Playwright show it as skipped. (To have every report list it, tag it `@skip` instead: see [Skip a scenario](../how-to/running/tag-filters.md#skip-a-scenario).)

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
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    test: { tagFilter: "not @known-failure" },
  },
});
```

Run the excluded scenarios on demand with `autometa run --tags @known-failure`. `--tags` replaces `test.tagFilter` for that run (see above). A scenario that no selection should bring back belongs in `test.exclude` instead, which `--tags` does not replace: see [Choose and exclude scenarios with tags](../how-to/running/tag-filters.md).

**The scenario is not finished.** End it with `skip(reason)` from the world. The scenario is reported as `pending` in its events, in the Messages stream and in the standalone runtime (with the reason), and as skipped under Vitest and Playwright; it is never `failed` and never `passed` (Jest cannot skip a running test and shows it as passed):

```ts
Given("the payment provider is stubbed", ({ skip }) => {
  skip("stub not written yet");
});
```

See [Pending steps](../reference/technical/events.md) for how pending scenarios are reported.

The standalone runtime (`autometa run --standalone`) prints such a scenario with `◌` (pending) and the reason after its name, and counts it under `Pending`, not `Passed` and not `Skipped`. A scenario on a node whose `requires` the profile does not meet is printed and counted the same way, with its reason. A run with only passed, skipped and pending scenarios exits `0`.

```text
Feature: Payments
  ◌ Scenario: Pay by card (pending: stub not written yet) (0.61 ms)
    ○ Given the card is valid
Environment: default | Total: 1 | Pending: 1 | Duration: 8 ms
```

`Skipped:` is for scenarios that did not run (`@skip`, skip mode, no steps); one the tag filter left out is counted apart, as `Not selected:`. `Pending:` counts every scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet), a scenario declared pending in its scope (the `pending` option of the scopes API) and every scenario of a [dry run](../reference/technical/cli.md#dry-run). Neither fails the run.

### A scenario with no steps

A scenario with no steps checks nothing, so Autometa does not run it and does not pass it. It is **skipped**, with the reason `no-steps`, on every runner. That makes it safe to write the titles of a feature first and the steps later: the run stays green, and the drafts show as skipped instead of as checked.

```gherkin title="features/refunds.feature"
Feature: Refunds

  Background:
    Given a signed-in customer

  Scenario: Refund a paid order
    Given a paid order
    When the customer asks for a refund
    Then the refund is accepted

  Scenario: Refund after the return window

  Scenario Outline: Refund by method
    Examples:
      | method |
      | card    |
      | voucher |
```

The first scenario runs, with the Background. The other two have no steps of their own, so each is skipped: none of their `Before` or `After` hooks run, no fixture is built, and the Background is **not** run for them either. The outline row for `card` and the one for `voucher` are two skipped scenarios.

What each runner prints:

| Runner | The empty scenario |
| --- | --- |
| Standalone (`autometa run --standalone`) | `○ Scenario: Refund after the return window`, with `(skipped: no-steps)` after its name. Counted under `Skipped`; the exit code is not changed |
| Vitest | a skipped test (`↓`), counted as skipped |
| Jest | a skipped test, counted as skipped (the executor declares it skipped, so Jest does not run it) |
| Playwright | a skipped test, counted as skipped |

On every runner the scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and the Messages stream carries `{ "version": 1, "status": "skipped", "reason": "no-steps" }` on its test case ([Skipped scenarios](../reference/technical/events.md#skipped-scenarios)). A tag filter that excludes the scenario comes first, so its reason is the filter's. `.only` on an empty scenario focuses nothing. A dry run (`--dry-run`) skips it the same way, since there are no steps to resolve.

A `Rule:` with no scenario in it, and a `Scenario Outline:` with no `Examples:` rows, run nothing and are not declared to the runner, so they no longer fail a Vitest or Jest file. A feature file with no scenarios at all is left to the runner: Vitest and Jest fail a test file that has no tests, and Playwright and the standalone runtime run nothing.

[AM2113](../reference/technical/error-codes.md#am2113) names each of these blocks, with its file and line, as a warning. `autometa verify` prints it and exits `0`; `autometa verify --strict` exits `4`, and so does `autometa run --strict`, which stops before anything runs. Without `--strict` the run goes on as described above.

**Before:** a scenario with no steps was reported as passed, and the Background and the hooks ran for it. **After:** it is skipped, and neither runs. If you counted on the old pass, give the scenario a step that says what it checks.

### When two step definitions match the same text

A step is looked up on the feature's node first, then on its parent, up to the root, and **the nearest node wins**. A group can therefore change one step of the root for itself by writing a step with the same text, and other groups keep the root's.

Two definitions on the **same node** that match one step are ambiguous: a run takes the first one registered. Registration order is the order in which the step files are loaded, then the order of the calls inside each file. It never depends on how many other steps are registered, so adding a step elsewhere cannot change which definition wins.

```ts
// src/groups/orders/orders.steps.ts (registered first)
Given("I order {int} flat whites", (count: number) => { /* runs */ });

// src/groups/orders/office.steps.ts (registered second)
Given("I order {int} {word}", (count: number, drink: string) => { /* never runs for flat whites */ });
```

Both definitions match `Given I order 12 flat whites` at the same rank, so the first one runs. Use `pnpm exec autometa steps` (or `autometa verify`) to list every such overlap as an ambiguous step ([AM2102](../reference/technical/error-codes.md#am2102)). See [Check your steps](../how-to/checking/check-your-steps.md) for the report, and for steps defined on a node the feature cannot see.

### Features in another language

A feature file can be written in any language Gherkin supports. Start it with a `# language:` comment naming the language, and use that language's keywords. Steps are defined as usual, with `Given`, `When` and `Then`:

```gherkin
# language: pt
Funcionalidade: Café

  Cenário: Pedir um espresso
    Dado the coffee bar is open
    Quando I order 1 espresso
    E I order 1 flat white
    Então the order total is 5.50 EUR
```

```ts
// src/suite.ts
root.Given("the coffee bar is open", () => { /* ... */ });
root.When("I order {int} {word}", (count: number, drink: string) => { /* ... */ });
root.Then("the order total is {float} EUR", (total: number) => { /* ... */ });
```

Autometa reads what each keyword does from the Gherkin parser, so it does not matter that the word is `Dado` and not `Given`. `Dado` runs a `Given` definition, `Quando` a `When` and `Então` a `Then`. A conjunction (`E`, `Mas`, `And`, `But`) and `*` take any definition, as they do in English. The step text is matched as written, in whatever language it is in. This works the same on every runner. In a step's `keyword` metadata you get the word as it is written in the file (`"Dado "`).

## Detailed step inputs (tables, doc strings, scenario metadata)

### Data tables

A table sits directly under the step text:

```gherkin
When the rota is posted
  | name  | shift   |
  | Ada   | opening |
  | Quinn | closing |
```

The step declares the table it reads in its options, `{ table: tableOf() }`, and reads it from `table` on the world. It is a table of strings with cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()`, and Cucumber-JVM's `row`, `column`, `cell`, `subTable`, `height`, `width`, `isEmpty` and `hashesBy`. `tableOf` is a member of the node (`export const { When, tableOf } = root`). A step that declares no table has none: reading its `table` is a compile error, and a feature that gives it a table fails it when it starts ([AM2302](../reference/technical/error-codes.md#am2302)):

```ts title="src/suite.ts"
When("the rota is posted", { table: tableOf() }, ({ table, state }) => {
  const rows = table.hashes();                      // [{ name: "Ada", shift: "opening" }, ...]
  state.total = rows.length;
});
```

Name the columns, `tableOf({ name: "string", shift: "string" })`, to convert each cell to its type before the step runs; add `.optional()` for a step that runs with or without a table (`table` is then `undefined` without one).

A table of keys and values reads as an object with `rowsHash()`:

```gherkin
When the cafe is configured
  | opens  | 07:00 |
  | closes | 17:00 |
```

```ts
When("the cafe is configured", { table: tableOf() }, ({ table }) => {
  const hours = table.rowsHash();                   // { opens: "07:00", closes: "17:00" }
});
```

A key/value table whose fields are any (the scenario names them, so the step cannot) reads as typed values with `extraColumns`: every column the step does not name is read with the cell type you give, and `#null` and `#notpresent` mean what they say in a `json` cell. A vertical table is read with `transpose: true`:

```gherkin
When the order is placed
  | status | paid        |
  | total  | 12.5        |
  | coupon | #null       |
  | gift   | #notpresent |
```

```ts
When("the order is placed", { table: tableOf({}, { extraColumns: "json" }), transpose: true }, ({ table }) => {
  const [order] = table.hashes();                   // { status: "paid", total: 12.5, coupon: null }: no `gift` key
});
```

[Data tables](../reference/api/data-tables.md) documents every accessor, with examples of `hashesBy` for a grid with row and column headers and of the `toMatchTable` matchers.

### Doc strings

A doc string is attached to a step with triple quotes. The step declares it, `{ docString: docStringOf() }`, and reads it from `docString` on the world: `content` is the text, and `contentType` is the media type written after the opening delimiter. A step that declares no doc string has none, and a feature that gives it one fails it ([AM2309](../reference/technical/error-codes.md#am2309)):

```gherkin
Given the shop notice is posted
  """
  Closed on Monday
  """
```

```ts
Given("the shop notice is posted", { docString: docStringOf() }, ({ docString, ensure }) => {
  ensure(docString.content).toBe("Closed on Monday");
});
```

A media type after the opening delimiter (`"""json`) is `docString.contentType`. To use the contents as data, have the declaration parse them and check them against a schema (any Standard Schema), `docStringOf.json(NoteSchema)`, and read `value`:

```gherkin
Given the order note is recorded
  """json
  { "note": "no sugar", "pickup": "counter" }
  """
```

```ts
Given("the order note is recorded", { docString: docStringOf.json(NoteSchema) }, ({ docString, state }) => {
  state.note = docString.value;                     // { note: string; pickup: string }, checked before the step ran
});
```

### A table and a doc string on one step

A step can carry both a data table and a doc string. Gherkin 42 accepts them in either order, and a step that declares both reads both. Neither one reaches the next step.

```gherkin
When the baristas place these orders with a note
  | drink    | quantity |
  | latte    | 2        |
  | espresso | 1        |
  """json
  { "note": "no sugar" }
  """
Then the bill is 11
```

```ts
When(
  "the baristas place these orders with a note",
  { table: tableOf({ drink: "string", quantity: "int" }), docString: docStringOf.json(NoteSchema) },
  ({ table, docString, state, log }) => {
    log(`note: ${docString.value.note}`);
    state.total = table.hashes().reduce((sum, order) => sum + order.quantity * priceOf(order.drink), 0);
  }
);
```

Scenario outlines replace `<placeholders>` in the table cells and in the doc string. Autometa's own writer (`simpleToGherkin`) always puts the doc string before the table.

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


### Step metadata and pickle context

A step knows which feature and scenario it belongs to, and which step it is. All of it is on the world, read-only:

```ts title="src/suite.ts"
Then("the telemetry is logged", ({ feature, scenario, step, log }) => {
  log(`${feature.uri}: ${scenario.name} (${scenario.tags.join(" ")}): ${step.keyword} ${step.text} (line ${step.line})`);
});
```

- `feature` is `{ name, tags, uri }`: the feature's name, its own tags, and its file relative to the project root with `/` between folders.
- `scenario` is `{ name, tags }`, plus `example` (`{ index, values }`, the row of an outline, `index` counting from 0 in its `Examples` table) when the scenario is a row of a scenario outline.
- `step` is `{ text, keyword, type, line }`: the word as written in the feature file (`"Given"`, `"And"`, `"*"`, or the language's own word), what the step is (`"context"`, `"action"`, `"outcome"` or `"unknown"`; `And` and `But` take the type of the step before them), and its 1-based line (for an outline row, its line in the outline).

Outside a running scenario `scenario` and `step` are empty (`{ name: "", tags: [] }` and `{ text: "", keyword: "", type: "unknown", line: 0 }`).

The hooks that run after something are told how it went: `AfterStep` has `step.status` and `step.error`, and `After` has `scenario.status` and `scenario.error`. See [Know where you are, and how it went](./suite-tree.md#know-where-you-are-and-how-it-went).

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
import { generatePickles, parseGherkin } from "@autometa/autometa/gherkin";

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

For full runtime helper APIs and pickle structures, see [Reference → Step runtime helpers](../reference/api/step-runtime.md).


## Logging from a step

`log` is on the world at every scope, and you destructure it like `ensure`: `({ log })`. It is console-shaped. `log(...)` writes an `info` entry; `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. Values are formatted as the console formats them (`util.format`: `%s` and `%d`, objects to depth 4, no colour), and any secret in them is masked. A call with one string writes that string.

The entry belongs to the step or hook that was running. It is an event for every listener, a line in the [Messages stream](../reference/technical/messages.md#log-entries) and the report, and, in the standalone runtime, a line in the terminal under its step.

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});

root.Given("the customer is {word}", (name: string, { log }) => {
  log.debug("looked up", name, "in 3 ms");
});
root.When("the customer orders {int} latte", (count: number, { log }) => {
  log("ordering", count, "latte");
  console.log("placed order", 201); // captured: an entry of this step, not a line on the terminal now
});
root.Then("the till answers", ({ log }) => {
  log.warn("the till is slow: %d ms", 840);
});
root.Then("the order was accepted", ({ log }) => {
  log.error("the till refused the order");
  throw new Error("the order was refused");
});
```

```gherkin title="src/features/orders.feature"
Feature: Orders

  Scenario: An order is placed
    Given the customer is Maya
    When the customer orders 2 latte
    Then the till answers

  Scenario: An order is refused
    Given the customer is Maya
    When the customer orders 2 latte
    Then the order was accepted
```

### What the terminal shows

A scenario that **did not pass** shows every entry of every step, in order, under the step that wrote it. A scenario that **passed** is one line, except for the entries someone wants to see: the ones from the console, and the ones at `warn` or `error`, each under a dim line naming its step. `log(...)` at `info` and `debug` is a breadcrumb: it is in the events, the stream and the report, and on the terminal when something failed. `reporting.terminal.logs` changes the rule (`"all"` shows every entry of every scenario, `"failed"` only those of a scenario that did not pass; see [Terminal output](../reference/technical/terminal-output.md#log-entries)).

```text title="autometa run --standalone"
Feature: Orders
  ✓ Scenario: An order is placed (1 ms)
    When the customer orders 2 latte
        placed order 201
    Then the till answers
        warn  the till is slow: 840 ms
  ✗ Scenario: An order is refused (1 ms)
    ✓ Given the customer is Maya
        looked up Maya in 3 ms
    ✓ When the customer orders 2 latte
        ordering 2 latte
        placed order 201
    ✗ Then the order was accepted  src/features/orders.feature:11
        error the till refused the order

        Error: the order was refused

        src/suite.ts:17:9
          15 | root.Then("the order was accepted", ({ log }) => {
          16 |   log.error("the till refused the order");
        > 17 |   throw new Error("the order was refused");
             |         ^
          18 | });
        3 frames inside Autometa hidden (AUTOMETA_STACK=full shows them)
Environment: default | Total: 2 | Passed: 1 | Failed: 1 | Duration: 12 ms
```

### `console.log` while you debug

In the standalone runtime, `console.log`, `console.info`, `console.debug`, `console.warn` and `console.error` in a step or a hook of a scenario become entries of that step, at the level the method names, and are **not written at that moment**: the terminal prints them under the step when the scenario ends. That is what makes the output readable (a line is never far from the step that wrote it, and a passing run stays quiet), and it changes what you see while you debug: a line written by a step that is still running does not appear until its scenario ends.

- When a step hangs and its output is wanted now, run with `AUTOMETA_CONSOLE=inherit`, or set `test: { console: "inherit" }` in the config. Nothing is captured then, and the console writes at once, as it did before.
- Outside a step or hook (while files load, between scenarios, in a hook that belongs to no scenario) the console is untouched. So are `console.dir`, `console.table`, `console.group`, `console.trace` and direct writes to `process.stdout`.
- Vitest, Jest and Playwright capture the console themselves, per test or per file, and print it with their own reports. Autometa patches nothing there. Under Playwright the entries made with `log` reach the reporter as events like everywhere else.
- `logging.groupSteps` wraps a step's console output in `console.group`; the standalone runtime ignores it while the console is captured, because the entries are already under their step.

### Pointing your own logger at `log`

Autometa adds no logging library: what pino, winston or `debug` bring (transports, serialisers, child loggers, their own levels) is what listeners, the [Messages stream](../reference/technical/messages.md) and reporters already are. A project that has its own logger points it at `log`. A pino destination that writes each JSON line as a `log` entry of the step that is running:

```ts title="src/support/logger.ts"
import { Writable } from "node:stream";
import pino from "pino";
import { root } from "../suite";

const levels = { 10: "debug", 20: "debug", 30: "info", 40: "warn", 50: "error", 60: "error" } as const;

export const logger = pino(
  new Writable({
    write(chunk, _encoding, done) {
      const { level, msg } = JSON.parse(String(chunk));
      try {
        // `root.current()` is the running step's world, so the entry belongs to that step.
        root.current().log[levels[level as keyof typeof levels]](msg);
      } catch {
        // Outside a step there is no world: write the line as pino would.
        process.stdout.write(chunk);
      }
      done();
    },
  })
);
```

A plain class takes the world's `log` and calls its methods; they do not use `this`, so they can be passed around:

```ts title="src/support/till.ts"
import type { WorldOf } from "@autometa/autometa";

import type { root } from "../suite";

export class Till {
  constructor(private readonly log: WorldOf<typeof root>["log"]) {}

  async charge(amount: number): Promise<void> {
    this.log.debug("charging", amount);
    // ...
    this.log.info("charged", amount);
  }
}
```

A fixture's factory receives the world, so `new Till(world.log)` there writes under the step that first read the fixture.

## Fixtures instead of a composition root

What a step needs but a scenario should not build (an HTTP client, a database, a clock) is a **fixture**, declared on the node that owns it. A fixture is built when a step first reads it, lives for the scope you give it (scenario, feature, worker or run), and is undone when that scope ends:

```ts title="src/groups/orders/node.ts"
export const orders = root.group("orders", {
  fixtures() {
    return {
      till: ({ scenario, cleanup }) => {
        cleanup.add("close the till", () => { /* undo what was opened */ });
        return { name: scenario.name, isOpen: () => true };
      },
    };
  },
});
```

```ts title="src/groups/orders/orders.steps.ts"
Given("the till is open", ({ app, ensure }) => {
  ensure(app.till.isOpen()).toBe(true);        // built here, on the first read
});
```

A group can replace a fixture it inherits (`override`), and a package can put its own at the top of the world (`packageFixture`, `httpClient`). [Fixtures](./suite-tree.md#fixtures) has the scopes, the teardown order, `override` and `layers`.

## Parameter types

A parameter type is declared on a node with `defineParameterType`, and `{name}` in an expression of that node or any node below it uses it. The handler receives what the transformer returns, and the compiler checks that every `{name}` in an expression is a built-in or a type the node sees. [Cucumber Expressions](../how-to/steps-and-data/cucumber-expressions.md) has the built-ins and more examples.

```ts
const money = defineParameterType({
  name: "money",
  regexp: /\$(\d+)\.(\d{2})/,
  transformer: (dollars: string, cents: string) => Number(dollars) * 100 + Number(cents),
});
```

---

With these building blocks you can declare a tree, run it with `autometa run` or any host, and check it with [`autometa verify`](../how-to/checking/verify-your-project.md).

<!-- cSpell:enable -->
