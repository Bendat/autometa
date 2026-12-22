---
title: "Cucumber Expressions"
sidebar_label: "Define a parameter type"
description: "Write Cucumber expressions, use the built-in parameter types and define your own."
slug: /how-to/steps-and-data/cucumber-expressions
---

# Cucumber Expressions

Autometa matches steps with Cucumber Expressions. You define flexible step definitions with typed parameters, and a parameter type is declared on a node of your [suite tree](../../guide/suite-tree.md): a step of that node, or of any node below it, can use it.

## Built-in Types

The following types are available on every node, with no configuration:

| Type | Matches | Handler receives |
| --- | --- | --- |
| `{int}` | Integers (`42`, `-7`) | `number` |
| `{float}` | Decimals (`4.5`, `-0.25`, `.5`) | `number` |
| `{number}` | Same pattern as `{float}` | `number` |
| `{word}` | A single run of non-whitespace characters | `string` |
| `{string}` | Quoted text (`"..."` or `'...'`) | `string` without the quotes; `\"` and `\'` are unescaped |
| `{}` | Anything (anonymous) | `string` |
| `{double}` | Same pattern as `{float}` | `number` |
| `{bigdecimal}` | Same pattern as `{float}` | `string` (the matched text, so no precision is lost) |
| `{byte}`, `{short}`, `{long}` | Integers | `number` |
| `{biginteger}` | Integers | `bigint` |

`{int}`, `{float}`, `{number}` and `{string}` are used when Autometa suggests step definitions for undefined steps.

## Define the types you need

A parameter type is a name, a pattern and a conversion. `defineParameterType` takes Cucumber's own shape (`name`, `regexp`, `transformer`), and the node lists it under `parameterTypes`:

```ts title="src/suite.ts"
import { defineParameterType, defineSuite } from "@autometa/autometa";

const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text.toUpperCase(),
});

export const root = defineSuite({ parameterTypes: [drink] });
export const { Given } = root;

Given("I have a {drink} ready", (drink: string) => {
  // drink is "ESPRESSO", "LATTE" or "CORTADO"
});
```

- `regexp` is one `RegExp` or an array of them. The transformer receives the regexp's capture groups as strings, or the whole matched text when the pattern has none.
- The type the step receives is what the transformer returns. TypeScript infers it, and a `{name}` in an expression that is neither a built-in nor a type the node sees is a compile error naming it.
- A name is unique across the tree. Declaring `drink` again on a group below the root is [AM2502](../../reference/technical/error-codes.md#am2502), so a `{drink}` means one thing everywhere.
- The name cannot contain `{`, `}`, `(`, `)`, `\` or `/`.

Put a project's types in a file of their own and list them where they are used:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

export const color = defineParameterType({
  name: "color",
  regexp: /red|blue|green/,
  transformer: (text: string) => text.toUpperCase(),
});
```

```ts title="src/suite.ts"
import { defineSuite } from "@autometa/autometa";
import { color } from "./parameter-types";

export const root = defineSuite({ parameterTypes: [color] });
export const { Given } = root;

Given("I have a {color} ball", (color: string) => {
  // color is "RED", "BLUE" or "GREEN"
});
```

A group or a module can declare types of its own, visible below it:

```ts title="src/groups/orders/node.ts"
import { defineParameterType } from "@autometa/autometa";
import { root } from "../../suite";

const size = defineParameterType({ name: "size", regexp: /small|medium|large/, transformer: (text: string) => text });

export const orders = root.group("orders", { parameterTypes: [size] });
```

A transformer receives the matched text and nothing else. To look something up (a product in a database, say), have the type return the key, and do the lookup in the step through a [fixture](../../guide/suite-tree.md#fixtures), where a failure names the step.

## The v0 types, defined for a node

v0 of `@autometa/cucumber-expressions` had a few extra parameter types. v1 does **not** register them by default, so existing step definitions keep matching exactly as before. You define the ones you want, once, on the root:

| Type | Matches | Handler receives | Example step text | Value |
| --- | --- | --- | --- | --- |
| `{boolean}` | exactly `true` or `false` (lower case) | `boolean` | `the "dark-mode" feature flag is true` | `true` |
| `{bool}` | the same as `{boolean}` (its short v0 name) | `boolean` | `the newsletter opt-in is false` | `false` |
| `{date}` | an ISO 8601 date-time with `Z` or an offset (seconds and fractions optional), or a plain `YYYY-MM-DD` date | `Date` | `the release is scheduled for 2024-03-01` | `2024-03-01T00:00:00.000Z` |
| `{ordinal}` | digits followed by `st`, `nd`, `rd` or `th` | `number` | `I am 22nd in the queue` | `22` |
| `{text}` | text in double or single quotes | `string`, without the quotes; escape sequences are left untouched | `the banner reads 'Say "cheese"'` | `Say "cheese"` |

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

// Only the lower-case words match, so `yes`, `True` and `1` are undefined steps and not silently coerced.
export const boolean = defineParameterType({
  name: "boolean",
  regexp: /true|false/,
  transformer: (text: string) => text === "true",
});

export const bool = defineParameterType({
  name: "bool",
  regexp: /true|false/,
  transformer: (text: string) => text === "true",
});

// An ISO 8601 date-time with `Z` or an offset, or a plain YYYY-MM-DD date (midnight UTC).
export const date = defineParameterType({
  name: "date",
  regexp: /\d{4}-[01]\d-[0-3]\d(?:T[0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:[+-][0-2]\d:[0-5]\d|Z))?/,
  transformer: (text: string) => new Date(text),
});

// 1st, 22nd, 103rd: digits and a suffix.
export const ordinal = defineParameterType({
  name: "ordinal",
  regexp: /\d+(?:st|nd|rd|th)/,
  transformer: (text: string) => Number.parseInt(text, 10),
});

// Quoted text, with the quotes taken off and escape sequences left as they are.
export const text = defineParameterType({
  name: "text",
  regexp: /"(?:[^"\\]*(?:\\.[^"\\]*)*)"|'(?:[^'\\]*(?:\\.[^'\\]*)*)'/,
  transformer: (quoted: string) => quoted.slice(1, -1),
});
```

```ts title="src/suite.ts"
import { defineSuite, slot } from "@autometa/autometa";
import { bool, boolean, date, ordinal, text } from "./parameter-types";

export const root = defineSuite({
  parameterTypes: [boolean, bool, date, ordinal, text],
  state: {
    flags: slot<Map<string, boolean>>(),
    releaseDate: slot<Date>(),
    queuePosition: slot<number>(),
    banner: slot<string>(),
  },
});
export const { Given, When, Then, Before } = root;

// A slot is empty at the start of every scenario: give the flags a fresh map first.
Before(({ state }) => {
  state.flags = new Map();
});
```

Define only the ones you use. Every one is an ordinary parameter type: it can sit on the root, so that every group and module sees it, or on a group.

The definitions below are the ones in [`examples/parameter-types`](https://github.com/Bendat/autometa/tree/main/examples/parameter-types/src/parameter-types.ts), where the features that run them under Vitest and Jest are.

### Each type, with a worked example

#### `{boolean}` and `{bool}`

```gherkin
Scenario: Feature flags
  Given the "dark-mode" feature flag is true
  And the "beta-search" feature flag is false
  And the newsletter opt-in is true
```

```ts
Given("the {string} feature flag is {boolean}", (name: string, enabled: boolean, { state }) => {
  // name: string, enabled: boolean
  state.flags = new Map(state.flags).set(name, enabled);
});

Given("the newsletter opt-in is {bool}", (optedIn: boolean, { state }) => {
  state.flags = new Map(state.flags).set("newsletter", optedIn); // optedIn: boolean
});
```

Only the lower-case words match. `yes`, `no`, `True`, `FALSE`, `1`, `0` or `enabled` do not match a `{boolean}`
step at all, so a step written that way is reported as undefined (`AM2101: No step definition matched`) rather than
silently coerced.

#### `{date}`

```gherkin
Scenario: Release dates
  Given the release is scheduled for 2024-03-01
  Given the release is scheduled for 2024-03-01T06:07:08.123+02:00
```

```ts
Given("the release is scheduled for {date}", (date: Date, { state }) => {
  state.releaseDate = date; // date: Date
});
```

| Written in the step | `date.toISOString()` |
| --- | --- |
| `2024-03-01` | `2024-03-01T00:00:00.000Z` |
| `2024-03-01T06:07:08Z` | `2024-03-01T06:07:08.000Z` |
| `2024-03-01T06:07:08.123Z` | `2024-03-01T06:07:08.123Z` |
| `2024-03-01T06:07:08.123+02:00` | `2024-03-01T04:07:08.123Z` |
| `2024-03-01T23:30:00-05:00` | `2024-03-02T04:30:00.000Z` |
| `2024-03-01T06:07Z` | `2024-03-01T06:07:00.000Z` |

Things to know:

- A plain `YYYY-MM-DD` date is **midnight UTC**, not local midnight. West of UTC that instant falls on the
  previous local calendar day (`2024-03-01` is 29 February in New York), so read it with the `getUTC*` methods.
- A date-time **without** `Z` or an offset (`2024-03-01T06:07:08`) does not match, so `{date}` never guesses a time
  zone. Neither do `01/03/2024`, `1 March 2024` or `tomorrow`.

#### `{ordinal}`

```gherkin
Scenario Outline: Queue positions
  Given I am <ordinal> in the queue

  Examples:
    | ordinal |
    | 1st     |
    | 22nd    |
    | 103rd   |
```

```ts
Given("I am {ordinal} in the queue", (position: number, { state }) => {
  state.queuePosition = position; // 1, 22, 103 (number)
});
```

`first`, `1`, `#1` and `1 st` do not match. The suffix is not checked against the number, so `1th` also matches
and gives `1`.

#### `{text}`

```gherkin
Scenario: Banner text
  When the banner reads "Welcome back"
  When the banner reads 'Say "cheese"'
  When the banner reads "Say \"cheese\""
  When the banner reads ""
```

```ts
When("the banner reads {text}", (banner: string, { state }) => {
  state.banner = banner; // string
});
```

| Written in the step | `{text}` gives | Built-in `{string}` gives |
| --- | --- | --- |
| `"Welcome back"` | `Welcome back` | `Welcome back` |
| `'Say "cheese"'` | `Say "cheese"` | `Say "cheese"` |
| `"Say \"cheese\""` | `Say \"cheese\"` (backslashes kept) | `Say "cheese"` |
| `""` | empty string | empty string |

The only difference from the built-in `{string}` is escape handling: `{text}` passes escape sequences through
unchanged. Unquoted text does not match.

### Replacing one of them with your own

A type name is unique across the tree, so there is one `{date}` and the node that declares it decides what it means. To read a day/month/year date instead of the ISO one, define `date` that way, on the root, and do not define the ISO one:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

// A day/month/year date, read as midnight UTC.
export const date = defineParameterType({
  name: "date",
  regexp: /[0-3]\d\/[01]\d\/\d{4}/,
  transformer: (text: string) => {
    const [day, month, year] = text.split("/").map(Number);
    return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
  },
});
// "the invoice is due 31/12/2024" -> 2024-12-31T00:00:00.000Z
```

### A JSON value in step text

There is no built-in `{json}`: a JSON value in step text is ambiguous to match, so `json` is a [table cell type](../../reference/api/data-tables.md#json-cells-absent-null-or-a-value) only. When an expression needs one (an outline's cell, an expected value), define the type over the same reading a `json` cell uses, `readJsonCell`:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";
import { readJsonCell } from "@autometa/autometa/gherkin";

export const jsonValue = defineParameterType({
  name: "jsonValue",
  regexp: /\{.*\}|\[.*\]|"[^"]*"|[^\s"]+/,
  transformer: (text: string) => {
    const read = readJsonCell(text);
    if (!read.ok) {
      throw new Error(read.reason);
    }
    return read.value;
  },
});
// "the order total is 12.5" -> 12.5, "... is #null" -> null, '... is {"currency":"EUR"}' -> { currency: "EUR" }
```

Do not name it `json`: a table's `json` columns would then read their cells through it, in place of the built-in reading.

### Coming from v0 (legacy parity)

The definitions above give you back `{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}` with the same names and the same
matching text as v0. Differences for the types that are included:

- Patterns use non-capturing groups only. They match the same text, but each parameter now yields exactly one value.
- There is no `{number}` to define, because v1 has `{number}` built in.

If a step uses one of these types and no node above it declares it, TypeScript reports the unknown `{date}` where the step is written, and `autometa steps` and `autometa verify` report the step.

#### Not included: `{primitive}`, `{any}` and `{unknown}`

v1 is a breaking release, so the broadest v0 types are intentionally gone, and defining the types above does not
bring them back:

- `{primitive}` guessed at values. It turned ordinary words into other types (`active`/`enabled` became `true`,
  `inactive`/`disabled` became `false`, `missing` became `undefined`), guessed the number locale (`1,000` was `1000`
  but `1.000` was `1`, and `1,5` was `1.5`), dropped leading zeros and lost precision on integers above 2^53, turned
  `YYYY-MM-DD` into a `Date`, and typed the handler argument as `unknown`.
- `{any}` and `{unknown}` matched everything (`.*`) greedily, which makes expressions ambiguous.

Replace each `{primitive}` with the narrowest type that says what the step expects:

| The step takes | Use | Handler receives |
| --- | --- | --- |
| a whole number | `{int}` | `number` |
| a decimal | `{float}` | `number` |
| quoted text | `{string}` or your `{text}` | `string` |
| a word, code or run of digits (keeps leading zeros) | `{word}` | `string` |
| `true` / `false` | your `{boolean}` | `boolean` |
| an ISO date or date-time | your `{date}` | `Date` |
| genuinely mixed values | a narrow parameter type of your own | your type |

```ts
// v0
Given("the order status is {primitive}", (status, world) => { /* "active" became true */ });
Given("the tracking code is {primitive}", (code, world) => { /* 000123 became 123 */ });

// v1
Given("the order status is {word}", (status: string, { state }) => {
  state.status = status; // "active" stays "active"
});
Given("the tracking code is {word}", (code: string, { state }) => {
  state.trackingCode = code; // "000123" stays "000123"
});
```

For a step that really accepts mixed values, define a strict type instead of a catch-all. This one only matches
JSON literals and lets `JSON.parse` decide the value, so `active`, `missing`, `1,000` or `007` simply do not match:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

type JsonLiteral = null | boolean | number | string;

export const jsonLiteral = defineParameterType({
  name: "jsonLiteral",
  regexp: /null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*"/,
  transformer: (text: string) => JSON.parse(text) as JsonLiteral,
});

// When the setting "retries" is set to 3        -> 3 (number)
// When the setting "proxy" is set to null       -> null
// When the setting "label" is set to "nightly"  -> "nightly" (string)
When("the setting {string} is set to {jsonLiteral}", (key: string, value: JsonLiteral, { state }) => {
  state.settings = new Map(state.settings).set(key, value);
});
```
## Advanced usage

### Typing comes with the type

You do not write a type map. The step's parameter is typed from what the transformer returns, so `{color}` above is a `string` and `{date}` is a `Date`, and a handler that declares another type for the argument does not compile.

### Types in a step pack

A [step pack](../../guide/suite-tree.md#step-packs) lists the parameter types its expressions use in `requires.parameterTypes`, and the node it is attached to must declare them. A node that does not fails to compile, and the message names the missing type.
