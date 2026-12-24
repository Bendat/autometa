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

### Regexp flags, and accented text

Add the `u` flag to match by Unicode property, so that a name is not limited to `A` to `Z`:

```ts title="src/parameter-types.ts"
import { defineParameterType } from "@autometa/autometa";

export const city = defineParameterType({
  name: "city",
  regexp: /\p{Lu}[\p{L} ]*/u,
  transformer: (text: string) => text,
});
// "I visit {city}" matches "I visit São Paulo" and "I visit Zürich"
```

A step expression is matched by one `RegExp`, joined from its text and the patterns of its parameter types, so a
flag cannot apply to one parameter only:

- `u` is kept. When one type in an expression has it, the whole joined pattern is compiled with `u`.
- `d` is allowed. It changes nothing about what matches.
- `i`, `m`, `g` and `y` are refused when the type is defined, with an error that names the type and the flag. In place
  of `i`, write both cases: `/[Ee]spresso|[Ll]atte/`.
- `s` and `v` are ignored, with the warning [AM2541](../../reference/technical/error-codes.md#am2541). 2.0 will refuse them.

The other patterns in an expression that is compiled with `u` must be readable with it, the other alternatives of the
same type included (`regexp` may be a list). `u` is stricter about escapes:
`/a\-b/` is valid without it and not with it. A pattern without `u` that has `\p{`, `\P{` or `\u{` is refused there too,
because `u` would change what it means. In both cases the error, [AM2542](../../reference/technical/error-codes.md#am2542), names the type; remove the needless escape, or add `u`
to that type.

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

## A JSON value in step text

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

<details>
<summary>Coming from v0</summary>

`{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}` are not built in. [The v0 parameter types](../../migrating/v0-parameter-types.md) has a definition of each to paste, and says what replaces `{primitive}`.

</details>

## Advanced usage

### Typing comes with the type

You do not write a type map. The step's parameter is typed from what the transformer returns, so `{color}` above is a `string` and `{date}` is a `Date`, and a handler that declares another type for the argument does not compile.

### Types in a step pack

A [step pack](../../guide/suite-tree.md#step-packs) lists the parameter types its expressions use in `requires.parameterTypes`, and the node it is attached to must declare them. A node that does not fails to compile, and the message names the missing type.
