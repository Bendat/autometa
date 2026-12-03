---
sidebar_position: 7
---

# Cucumber Expressions

Autometa supports Cucumber Expressions for matching steps. This allows you to define flexible step definitions with typed parameters.

## Built-in Types

The following types are available out of the box:

| Type | Matches | Output |
| --- | --- | --- |
| `{int}` | Integers | `number` |
| `{float}` | Floats | `number` |
| `{word}` | Single word | `string` |
| `{string}` | Quoted string ("..." or '...') | `string` |
| `{}` | Anything (anonymous) | `string` |

## Legacy Parameter Type Preset (opt-in)

v0 of `@autometa/cucumber-expressions` registered a few extra parameter types. They are **not** registered by default in v1, so existing behaviour does not change, but the same set is available as an opt-in preset:

```ts
import { CucumberRunner } from "@autometa/runner";
import { autometaParameterTypes } from "@autometa/cucumber-expressions";

const runner = CucumberRunner.builder()
  .parameterTypes(autometaParameterTypes)
  // ...
```

`autometaParameterTypes` is a `ParameterTypeDefinition[]` (usable for any world type), so it can be combined with your own definitions: `.parameterTypes([...autometaParameterTypes, ...myParameterTypes])`. The individual definitions (`booleanParameterType`, `primitiveParameterType`, and so on) are exported too, if you only want some of them. Registering a type whose name is already taken (for example your own `{date}`) throws, so pick one or the other.

| Type | Matches | Output |
| --- | --- | --- |
| `{boolean}`, `{bool}` | `true` or `false` | `boolean` |
| `{primitive}` | See below | `null`, `undefined`, `boolean`, `number`, `Date` or `string` |
| `{date}` | ISO date-time (`2023-04-05T06:07:08Z`, with optional milliseconds, offset or no seconds) or `YYYY-MM-DD` | `Date` |
| `{ordinal}` | `1st`, `2nd`, `3rd`, `4th`, ... | `number` (`1`, `2`, ...) |
| `{text}` | Quoted string (`"..."` or `'...'`) | `string` without the quotes (escape sequences are left untouched) |
| `{any}`, `{unknown}` | Anything (`.*`) | `string` |

`{primitive}` infers a value from the text:

| Text | Output |
| --- | --- |
| `null` | `null` |
| `undefined`, `missing` | `undefined` |
| `true`, `enabled`, `active` | `true` |
| `false`, `disabled`, `inactive` | `false` |
| `NaN`, `Infinity`, `-Infinity` | the matching number |
| ISO date-time, `YYYY-MM-DD` | `Date` |
| `12`, `-1.5`, `.5`, `1,000.50`, `1.000,50`, `1,5` | `number` (thousands separators are removed; a trailing `,ddd` group after a comma is thousands, otherwise a comma is a decimal separator) |
| `"text"` or `'text'` | `string` without the quotes. Quoting forces a string, so `"123"` and `"2023-04-05"` stay text |
| `empty` | `"empty"` (the keyword is matched, as in v0, but has no special value) |

```ts
Given("the field is {primitive}", (value) => {
  // 'the field is null'      -> null
  // 'the field is 42'        -> 42
  // 'the field is "42"'      -> "42"
  // 'the field is enabled'   -> true
  // 'the field is 2023-04-05' -> Date
});
```

Differences from v0: patterns use non-capturing groups only (they match the same text), the period-delimited number pattern now escapes its `.`, number parsing follows the pattern that matched instead of the first prefix that looked like a number (so `1,5` is `1.5` rather than `15`), quoted values are always strings, and the preset has no `{number}` because v1 already registers `{number}` by default.

These types are excluded from snippet generation (`useForSnippets: false`) so adding the preset does not change generated step suggestions.

## Custom Parameter Types

You can define your own parameter types to match specific patterns and transform them into rich objects. This keeps your step definitions clean and type-safe.

### Defining Parameter Types

Create a `ParameterTypeDefinition[]` and export it.

```ts
// src/support/parameter-types.ts
import type { ParameterTypeDefinition } from "@autometa/cucumber-expressions";
import type { MyWorld } from "../world";

export const myParameterTypes: ParameterTypeDefinition<MyWorld>[] = [
	{
		name: "color",
		pattern: /red|blue|green/,
		transform: (value) => String(value).toUpperCase(),
	},
];
```

### Registering Parameter Types

Pass your parameter type definitions to the `CucumberRunner` builder.

```ts
// src/step-definitions.ts
import { CucumberRunner } from "@autometa/runner";
import { myParameterTypes } from "./support/parameter-types";

const runner = CucumberRunner.builder()
  .parameterTypes(myParameterTypes)
  // ...
```

### Using Custom Types

Now you can use your custom type in your step definitions.

```ts
Given("I have a {color} ball", (color, world) => {
  // color is "RED", "BLUE", or "GREEN"
  world.ball.color = color;
});
```

## Advanced Usage

### Context-Aware Transformers

Transformers can access the `World` object, allowing you to perform validation or lookups based on the current scenario state.

```ts
export const myParameterTypes: ParameterTypeDefinition<MyWorld>[] = [
	{
		name: "product",
		pattern: /[a-z]+/,
		transform: (value, context) => {
			const name = String(value);
			const product = context.world.db.findProduct(name);
			if (!product) {
				throw new Error(`Product ${name} not found`);
			}
			return product;
		},
	},
];
```

### Strong Typing

You can define a type map to ensure your step definitions are type-safe.

```ts
interface MyExpressionTypes {
  readonly color: "RED" | "BLUE" | "GREEN";
  readonly product: Product;
}

const runner = CucumberRunner.builder()
  .expressionMap<MyExpressionTypes>()
  // ...
```

Now, TypeScript will infer the correct types for your step arguments.
