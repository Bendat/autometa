---
sidebar_position: 7
---

# Cucumber Expressions

Autometa supports Cucumber Expressions for matching steps. This allows you to define flexible step definitions with typed parameters.

## Built-in Types

The following types are registered on every runner, with no configuration:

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

## The `autometaParameterTypes` preset (opt-in)

v0 of `@autometa/cucumber-expressions` registered a few extra parameter types. v1 does **not** register them by
default, so existing step definitions keep matching exactly as before, but the same set is available as an opt-in
preset:

| Type | Matches | Handler receives | Example step text | Value |
| --- | --- | --- | --- | --- |
| `{boolean}` | exactly `true` or `false` (lower case) | `boolean` | `the "dark-mode" feature flag is true` | `true` |
| `{bool}` | the same as `{boolean}` (its short v0 name) | `boolean` | `the newsletter opt-in is false` | `false` |
| `{date}` | an ISO 8601 date-time with `Z` or an offset (seconds and fractions optional), or a plain `YYYY-MM-DD` date | `Date` | `the release is scheduled for 2024-03-01` | `2024-03-01T00:00:00.000Z` |
| `{ordinal}` | digits followed by `st`, `nd`, `rd` or `th` | `number` | `I am 22nd in the queue` | `22` |
| `{text}` | text in double or single quotes | `string`, without the quotes; escape sequences are left untouched | `the banner reads 'Say "cheese"'` | `Say "cheese"` |

### Enable the preset

The preset is registered on the runner builder, not in `autometa.config.ts`. Register it in the module that builds
your steps environment (the file your config lists under `roots.steps`), and add an `.expressionMap<...>()` entry
for each type so step handlers get typed arguments:

```ts title="src/step-definitions.ts"
import { CucumberRunner } from "@autometa/core/runner";
import { autometaParameterTypes } from "@autometa/core/cucumber"; // or "@autometa/cucumber-expressions"

interface ExpressionTypes extends Record<string, unknown> {
	readonly boolean: boolean;
	readonly bool: boolean;
	readonly date: Date;
	readonly ordinal: number;
	readonly text: string;
}

interface ShopWorld {
	flags: Map<string, boolean>;
	releaseDate?: Date;
	queuePosition?: number;
	banner?: string;
}

const runner = CucumberRunner.builder()
	.expressionMap<ExpressionTypes>() // types the handler arguments
	.withWorld<ShopWorld>(() => ({ flags: new Map() }))
	.parameterTypes(autometaParameterTypes); // registers the runtime behaviour

export const stepsEnvironment = runner.steps();
export const { Given, When, Then, ensure } = stepsEnvironment;
```

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/core/config";

export default defineConfig({
	default: {
		runner: "vitest",
		roots: {
			features: ["./features"],
			steps: ["./src/step-definitions.ts", "./src/steps"],
		},
	},
});
```

`.parameterTypes(...)` registers the patterns and transforms; `.expressionMap<...>()` only affects TypeScript.
Without the expression map the preset's arguments are typed as `unknown`.

`autometaParameterTypes` is a plain `ParameterTypeDefinition[]` that works with any world type, so it combines with
your own definitions. Both of these are equivalent:

```ts
CucumberRunner.builder()
	.parameterTypes(autometaParameterTypes)
	.parameterTypes(myParameterTypes);

CucumberRunner.builder().parameterTypes([...autometaParameterTypes, ...myParameterTypes]);
```

The individual definitions are exported too, if you only want some of them: `booleanParameterType`,
`boolParameterType`, `dateParameterType`, `ordinalParameterType` and `textParameterType`.

```ts
import { dateParameterType, ordinalParameterType } from "@autometa/cucumber-expressions";

CucumberRunner.builder().parameterTypes([dateParameterType, ordinalParameterType, ...myParameterTypes]);
```

Preset types are excluded from snippet generation (`useForSnippets: false`), so adding the preset does not change
the step definitions Autometa suggests for undefined steps.

### Each type, with a worked example

#### `{boolean}` and `{bool}`

```gherkin
Scenario: Feature flags
  Given the "dark-mode" feature flag is true
  And the "beta-search" feature flag is false
  And the newsletter opt-in is true
```

```ts
Given("the {string} feature flag is {boolean}", (name, enabled, world) => {
	// name: string, enabled: boolean
	world.flags.set(name, enabled);
});

Given("the newsletter opt-in is {bool}", (optedIn, world) => {
	world.flags.set("newsletter", optedIn); // optedIn: boolean
});
```

Only the lower-case words match. `yes`, `no`, `True`, `FALSE`, `1`, `0` or `enabled` do not match a `{boolean}`
step at all, so a step written that way is reported as undefined (`No step definition matched`) rather than
silently coerced.

#### `{date}`

```gherkin
Scenario: Release dates
  Given the release is scheduled for 2024-03-01
  Given the release is scheduled for 2024-03-01T06:07:08.123+02:00
```

```ts
Given("the release is scheduled for {date}", (date, world) => {
	world.releaseDate = date; // date: Date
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
Given("I am {ordinal} in the queue", (position, world) => {
	world.queuePosition = position; // 1, 22, 103 (number)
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
When("the banner reads {text}", (banner, world) => {
	world.banner = banner; // string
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

### Replacing a preset type with your own

Parameter type names are unique per runner. Registering a type whose name is already taken, for example your own
`{date}` next to the preset, throws `There is already a parameter type with name date` when the runner's steps are
created (`.steps()`), whatever the order of registration. To replace one preset type, filter it out:

```ts
import { CucumberRunner } from "@autometa/core/runner";
import {
	autometaParameterTypes,
	type ParameterTypeDefinition,
} from "@autometa/cucumber-expressions";

// A day/month/year date, read as midnight UTC.
const dayMonthYearDate: ParameterTypeDefinition<unknown, Date> = {
	name: "date",
	pattern: /[0-3]\d\/[01]\d\/\d{4}/,
	transform: (value) => {
		const [day, month, year] = String(value).split("/").map(Number);
		return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1));
	},
};

CucumberRunner.builder().parameterTypes([
	...autometaParameterTypes.filter((type) => type.name !== "date"),
	dayMonthYearDate,
]);
// "the invoice is due 31/12/2024" -> 2024-12-31T00:00:00.000Z
```

### Coming from v0 (legacy parity)

The preset gives you back `{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}` with the same names and the same
matching text as v0. Differences for the types that are included:

- Patterns use non-capturing groups only. They match the same text, but each parameter now yields exactly one value.
- There is no `{number}` in the preset, because v1 registers `{number}` by default.

If a v0 step uses one of these types and you do not register the preset, the step is reported as undefined
(`No step definition matched`), and compiling its expression fails with `Undefined parameter type 'date'`.

#### Not included: `{primitive}`, `{any}` and `{unknown}`

v1 is a breaking release, so the broadest v0 types are intentionally not part of the preset, and registering the
preset does not bring them back:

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
| quoted text | `{string}` or the preset's `{text}` | `string` |
| a word, code or run of digits (keeps leading zeros) | `{word}` | `string` |
| `true` / `false` | the preset's `{boolean}` | `boolean` |
| an ISO date or date-time | the preset's `{date}` | `Date` |
| genuinely mixed values | a narrow parameter type of your own | your type |

```ts
// v0
Given("the order status is {primitive}", (status, world) => { /* "active" became true */ });
Given("the tracking code is {primitive}", (code, world) => { /* 000123 became 123 */ });

// v1
Given("the order status is {word}", (status, world) => {
	world.order.status = status; // "active" stays "active"
});
Given("the tracking code is {word}", (code, world) => {
	world.order.trackingCode = code; // "000123" stays "000123"
});
```

For a step that really accepts mixed values, define a strict type instead of a catch-all. This one only matches
JSON literals and lets `JSON.parse` decide the value, so `active`, `missing`, `1,000` or `007` simply do not match:

```ts
import type { ParameterTypeDefinition } from "@autometa/cucumber-expressions";

type JsonLiteral = null | boolean | number | string;

export const jsonLiteralParameterType: ParameterTypeDefinition<unknown, JsonLiteral> = {
	name: "jsonLiteral",
	pattern: /null|true|false|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:[^"\\]|\\.)*"/,
	transform: (value) => JSON.parse(String(value)) as JsonLiteral,
	useForSnippets: false,
};

// When the setting "retries" is set to 3        -> 3 (number)
// When the setting "proxy" is set to null       -> null
// When the setting "label" is set to "nightly"  -> "nightly" (string)
When("the setting {string} is set to {jsonLiteral}", (key, value, world) => {
	world.settings.set(key, value);
});
```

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
