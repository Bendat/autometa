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

`autometaParameterTypes` is a `ParameterTypeDefinition[]` (usable for any world type), so it can be combined with your own definitions: `.parameterTypes([...autometaParameterTypes, ...myParameterTypes])`. The individual definitions (`booleanParameterType`, `dateParameterType`, and so on) are exported too, if you only want some of them. Registering a type whose name is already taken (for example your own `{date}`) throws when the runner's steps are created (`.steps()`), whatever the order of registration, so pick one or the other: to replace a single preset type, filter it out, for example `[...autometaParameterTypes.filter((type) => type.name !== "date"), myDateType]`.

Step handler arguments are typed through `.expressionMap<...>()` (for example `{ date: Date; ordinal: number; boolean: boolean; bool: boolean; text: string }`); without it, preset parameters are typed as `unknown`.

| Type | Matches | Output |
| --- | --- | --- |
| `{boolean}`, `{bool}` | `true` or `false` | `boolean` |
| `{date}` | ISO date-time (`2023-04-05T06:07:08Z`, with optional milliseconds, offset or no seconds) or `YYYY-MM-DD` | `Date` |
| `{ordinal}` | `1st`, `2nd`, `3rd`, `4th`, ... | `number` (`1`, `2`, ...) |
| `{text}` | Quoted string (`"..."` or `'...'`) | `string` without the quotes (escape sequences are left untouched) |

### Not included: `{primitive}`, `{any}` and `{unknown}`

v1 is a breaking release, so the broadest v0 types are intentionally not part of the preset:

- `{primitive}` guessed at values. It turned ordinary words into other types (`active`/`enabled` became `true`, `inactive`/`disabled` became `false`, `missing` became `undefined`), guessed the number locale (`1,000` was `1000` but `1.000` was `1`, and `1,5` was `1.5`), dropped leading zeros and lost precision on integers above 2^53, turned `YYYY-MM-DD` into a `Date`, and typed the handler argument as `unknown`.
- `{any}` and `{unknown}` matched everything (`.*`) greedily, which makes expressions ambiguous.

Use `{int}`, `{float}`, `{string}`, `{word}`, `{date}` or `{boolean}` instead, or define a narrow parameter type of your own (see [Custom Parameter Types](#custom-parameter-types)).

Differences from v0 for the types that are included: patterns use non-capturing groups only (they match the same text), and the preset has no `{number}` because v1 already registers `{number}` by default.

These types are excluded from snippet generation (`useForSnippets: false`) so adding the preset does not change generated step suggestions.

The [`parameter-types-preset` example](https://github.com/Bendat/autometa/tree/main/examples/parameter-types-preset) is a runnable playbook for all of the above, including the migration away from `{primitive}`. Its feature files run under both Vitest and Jest.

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
