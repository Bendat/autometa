---
title: "Step data, step info and pickles"
sidebar_label: "The world"
description: "What a step or hook can read about the step it runs: its table, doc string, names and pickle."
slug: /reference/api/step-runtime
---

# Step data, step info and pickles

This reference explains what a step or hook of a suite tree can read about the step it runs: the table and doc string written under it, the scenario and step names, and how pickles represent compiled Gherkin scenarios.

## What the world carries about the step

Every step handler receives these on the world (see [The world](./suite-tree-api.md#the-world) for the rest):

| Member | Type | Holds |
| --- | --- | --- |
| `table` | the step's declared table | the data table under the step, typed by the step's `table` option; `undefined` when declared `.optional()` and the feature gives none. A message type, not a table, when the step declares none |
| `docString` | the step's declared doc string | `{ content: string; contentType: string \| undefined; value? }`, typed by the step's `docString` option; `undefined` when declared `.optional()` and the feature gives none. A message type when the step declares none |
| `step` | `{ text: string }` | the text of the step being run, with its parameters filled in |
| `scenario` | `{ name: string; tags: readonly string[] }` | the scenario the step belongs to, and its tags |

The samples on this page share one root. It declares the state slots and the fixture they use:

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: {
    manifest: slot<string[]>(),
    payload: slot<unknown>(),
    crew: slot<Record<string, string>[]>(),
    inventory: slot<number[]>(),
  },
  fixtures() {
    return { inventory: () => ({ fetch: async () => [12, 4] }) };   // `app.inventory`
  },
});
export const { Given, When, Then } = root;

Given("the flight has {int} passengers", (count: number, { step, scenario, log }) => {
  log(`${step.text} (in "${scenario.name}", tags: ${scenario.tags.join(" ")})`);
});
```

### `log`

`log` is on the world of every step and hook. It is console-shaped: `log(...values)` writes an `info` entry, and `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. The values are formatted as the console formats them (`util.format` with no colour, objects to depth 4) and masked as every written value is. The entry belongs to the step or hook that was running, and the methods do not use `this`, so `const { warn } = log` works.

```ts
Given("the till is open", ({ log }) => {
  log("opened", { drawer: 1 });             // info
  log.debug("float is %d", 50);             // debug
  log.warn("the receipt printer is slow");  // warn
});
```

Each call is an `attachment` event whose media type carries the level ([Messages: log entries](../technical/messages.md#log-entries)). In the standalone runtime, `console.log` and its siblings in a step become entries the same way; see [Logging from a step](../../guide/authoring.md#logging-from-a-step).

The world is handed to the step, and a helper that is not handed it reads the running step's with the node's `current()`: `root.current().step.text`. Do not keep the world beyond the step or hook that received it. `current()` refuses a call made after the step ended ([AM2502](../technical/error-codes.md#am2502)).

## Doc strings

A doc string is attached to a step with triple quotes:

```gherkin
Given the manifest is recorded
  """
  flight: SP-102
  captain: Aster
  """
```

A step declares the doc string it reads, `{ docString: docStringOf() }`:

```ts
Given("the manifest is recorded", { docString: docStringOf().optional() }, ({ docString, state }) => {
  if (!docString) return;     // optional: undefined when the feature gives none
  state.manifest = docString.content.trim().split("\n");   // ["flight: SP-102", "captain: Aster"]
});
```

`content` is the text, with the indentation of the opening delimiter removed. Have the declaration parse it and check it against a schema (any Standard Schema), and read `value`:

```ts
Given("the payload is prepared", { docString: docStringOf.json(PayloadSchema) }, ({ docString, state }) => {
  state.payload = docString.value;   // the JSON, checked before the step ran
});
```

A media type written after the opening delimiter (`"""json`) is `docString.contentType`; it is also kept in the feature's AST and on the pickle step (`docStringMediaType`, below). A step that has both a table and a doc string declares both and reads both, in either order: see [A table and a doc string on one step](./data-tables.md#a-table-and-a-doc-string-on-one-step).

A step that declares no doc string has none. Reading its `docString` is a compile error, and a feature that gives such a step a doc string fails it when it starts ([AM2309](../technical/error-codes.md#am2309)); a doc string a step declares and the feature does not give fails it the same way unless the declaration is `.optional()`. `defineDocStringType` registers a doc-string type on a node (`docStringTypes`) for steps to name: see [Doc strings](./data-tables.md#doc-strings).

## Data tables

A table is attached immediately under the step text:

```gherkin
When the crew roster is loaded
  | name  | role  |
  | Ada   | pilot |
  | Quinn | ops   |
```

```ts
When("the crew roster is loaded", { table: tableOf() }, ({ table, state }) => {
  state.crew = table.hashes();   // [{ name: "Ada", role: "pilot" }, { name: "Quinn", role: "ops" }]
});
```

A step declares its table, as above; one that declares none has none, and a feature that gives it a table fails it ([AM2302](../technical/error-codes.md#am2302)). `table` is a `DataTable` (typed by the declaration, see [Typed tables](./data-tables.md#typed-tables)): cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()`, Cucumber-JVM's `row`, `column`, `cell`, `subTable`, `height`, `width` and `isEmpty`, and `hashesBy()`. With no columns named, every cell is a string. [Data tables](./data-tables.md) has each accessor with examples, a vertical table, a table keyed by column, and the `toMatchTable`, `toMatchTableInAnyOrder` and `toContainTableRows` matchers.

## Step timeouts

A step takes its options between the expression and the handler. `timeout` is a number of milliseconds or a duration string (`'500ms'`, `'30s'`, `'2m'`, `'1h'`):

```ts
When("the inventory service answers", { timeout: 200 }, async ({ app, state }) => {
  state.inventory = await app.inventory.fetch();
});
```

If the handler has not settled in time, the step fails with an `ExecutionTimeoutError` that names it:

```text
ExecutionTimeoutError: Step "When the inventory service answers" timed out after 200ms
```

The timeout covers the handler only (not `BeforeStep` or `AfterStep` hooks), cannot extend the scenario timeout from `test.timeout`, and does not cancel the handler. It does end the step: the step-end work still runs, so an `ensure.eventually` that was polling is stopped, and soft failures and un-awaited assertions from the step are reported (as the `cause` of the timeout error). A string that is not a duration (`'30sec'`), and a timeout of zero or less, is refused when the step is registered, with [AM2502](../technical/error-codes.md#am2502). [Hooks & Lifecycle: Step timeouts](../../concepts/lifecycle-and-scopes.md#step-timeouts) has the full rules and a worked example.

## Pickles (compiled scenarios + location data)

Pickles represent compiled, executable scenarios (including background steps). They are generated by `@autometa/gherkin` and used internally by the executor and event system.

`@autometa/gherkin` parses with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. A pickle step has both `dataTable` and `docString` when its step carries both (Gherkin 42 and later). These are Autometa's own pickle types, not the `Pickle` message from `@cucumber/messages`. The Cucumber Messages stream is a separate output, written by `autometa run --standalone --format messages:<path>`: see [Messages](../technical/messages.md).

```ts title="SimplePickle"
export interface SimplePickle {
  id: string;
  name: string;
  language: string;
  steps: SimplePickleStep[];
  tags: string[];
  uri?: string;
  feature: SimplePickleFeatureRef;
  scenario: SimplePickleScenarioRef;
  rule?: SimplePickleRuleRef;
}
```

```ts title="SimplePickleStep"
export interface SimplePickleStep {
  id: string;
  text: string;
  keyword: string;
  keywordType: string;
  /** And and But take the type of the step before them; `*` is "unknown". */
  type: "context" | "action" | "outcome" | "unknown";
  location: { line: number; column: number };
  comments?: string[];
  dataTable?: string[][];
  docString?: string;
  docStringMediaType?: string;
  astNodeIds: string[];
  scenario: SimplePickleScenarioRef;
  feature: SimplePickleFeatureRef;
  rule?: SimplePickleRuleRef;
  tags: string[];
  uri?: string;
  language: string;
}
```

```ts title="Pickle refs"
export interface SimplePickleFeatureRef {
  id: string;
  name: string;
  location: { line: number; column: number };
  tags: string[];
  comments?: string[];
}

export interface SimplePickleScenarioRef {
  id: string;
  name: string;
  location: { line: number; column: number };
  tags: string[];
  comments?: string[];
  type: "scenario" | "scenario_outline" | "background";
}

export interface SimplePickleRuleRef {
  id: string;
  name: string;
  location: { line: number; column: number };
  tags: string[];
  comments?: string[];
}
```

Pickle entries are useful for:

- building reporters that link to exact step locations
- reconstructing background steps in step timelines
- inspecting which Gherkin nodes were compiled for a scenario outline example

A step of a suite tree does not receive a pickle. It receives `scenario` (name and tags), `step` (its text), `table` and `docString` on the world, which is what most steps need.
