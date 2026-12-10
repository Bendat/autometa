# Parameter types preset (`autometaParameterTypes`)

A playbook for the opt-in v0 parameter type preset from
`@autometa/cucumber-expressions`: `{boolean}`, `{bool}`, `{date}`, `{ordinal}` and
`{text}`. The feature files describe the behaviour in plain language, the step
definitions show the code a project writes, and both fail if the behaviour changes.

The same feature files run twice, once through the Vitest plugin and once through
the Jest transformer, from one `autometa.config.ts`. No API or other services are
needed.

## Adopt it

Register the whole preset next to your own parameter types (this is what
[`src/runner.ts`](src/runner.ts) does):

```ts
import { CucumberRunner } from "@autometa/core/runner";
import { autometaParameterTypes } from "@autometa/cucumber-expressions";

interface ExpressionTypes extends Record<string, unknown> {
  readonly boolean: boolean;
  readonly bool: boolean;
  readonly date: Date;
  readonly ordinal: number;
  readonly text: string;
}

const runner = CucumberRunner.builder()
  .expressionMap<ExpressionTypes>() // typed handler arguments
  .parameterTypes(autometaParameterTypes)
  .parameterTypes(myOwnParameterTypes);
```

`.parameterTypes()` registers the runtime behaviour; `.expressionMap<...>()` is
what types the handler arguments (`{date}` becomes `Date` instead of `unknown`).
The preset is also re-exported from `@autometa/core/cucumber`.

Or cherry-pick single definitions:

```ts
import { dateParameterType, ordinalParameterType } from "@autometa/cucumber-expressions";

CucumberRunner.builder().parameterTypes([dateParameterType, ordinalParameterType, priorityParameterType]);
```

The individual exports are `booleanParameterType`, `boolParameterType`,
`dateParameterType`, `ordinalParameterType` and `textParameterType`.

## What this demonstrates

| Feature / scenario | Behaviour it pins down | Code it relies on |
| --- | --- | --- |
| [`01-boolean-and-bool`](features/01-boolean-and-bool.feature): *true and false become real booleans* | `{boolean}` gives the handler `true` / `false` as booleans | `Given("the {string} feature flag is {boolean}", (name, enabled, world) => ...)` |
| 01: *{bool} is the same type under its v0 short name* | `{bool}` behaves exactly like `{boolean}` | `Given("the newsletter opt-in is {bool}", ...)` |
| 01: *"&lt;word&gt;" is not a boolean* (yes, no, True, FALSE, 1, 0, enabled, trueish) | only lower-case `true` / `false` match; nothing else is coerced | the step simply does not match (undefined step) |
| [`02-date`](features/02-date.feature): *A plain calendar date is midnight UTC* | `2024-03-01` is `2024-03-01T00:00:00.000Z`; in a zone west of UTC its local day is 29 Feb, so read it with `getUTC*` | `Given("the release is scheduled for {date}", (date, world) => ...)` |
| 02: *A date-time with an offset is the same instant in UTC* | `Z`, `+02:00`, `-05:00`, optional seconds and fractions all become the exact instant | same step |
| 02: *Text that is not an ISO date with a zone does not match* | a date-time without `Z`/offset, `01/03/2024`, `1 March 2024`, `tomorrow` do not match, so no time zone is guessed | same step |
| [`03-ordinal`](features/03-ordinal.feature): *&lt;ordinal&gt; is the number &lt;number&gt;* | `1st`, `2nd`, `3rd`, `4th`, `11th`, `22nd`, `103rd` become numbers | `Given("I am {ordinal} in the queue", (position, world) => ...)` |
| 03: *"&lt;text&gt;" is not an ordinal* | `first`, `1`, `#1`, `1 st` do not match | same step |
| [`04-text`](features/04-text.feature): *Double and single quotes are both accepted and removed* | `"..."` and `'...'` both give the text without the quotes | `When("the banner reads {text}", (banner, world) => ...)` |
| 04: *The other kind of quote needs no escaping* | `'Say "cheese"'` and `"It's here"` keep the inner quote | same step |
| 04: *An escaped quote does not end the text and keeps its backslash* | `"Say \"cheese\""` gives `Say \"cheese\"` (escape sequences pass through unchanged) | same step |
| 04: *The built-in {string} removes the backslash instead* | contrast: `{string}` gives `Say "cheese"` | `When("... to {string}", ...)` |
| 04: *Empty quotes* / *Unquoted text is not {text}* | `""` gives `""`; unquoted words do not match | same step |
| [`05-opt-in-and-composition`](features/05-opt-in-and-composition.feature): *A runner without the preset does not know the v0 names* | nothing is registered by default | `CucumberRunner.builder().steps()` |
| 05: *A step that uses {date} without the preset never matches* | the run reports `No step definition matched` and lists the `{date}` step as a close match; compiling the expression names `Undefined parameter type 'date'` | same |
| 05: *The same step matches once the preset is registered* | adding the preset is all it takes | `.parameterTypes(autometaParameterTypes)` |
| 05: *Only {date} and {ordinal} from the preset, plus a custom {priority}* / *Types that were not picked stay unregistered* | individual exports compose with your own types; the rest stay unregistered | `.parameterTypes([dateParameterType, ordinalParameterType, priorityParameterType])` |
| 05: *Adding your own {date} after / before the preset fails when the runner is created* | a name can only be registered once; `.steps()` throws `There is already a parameter type with name date`, whatever the order | `.parameterTypes(autometaParameterTypes).parameterTypes([myDate])` |
| 05: *To use your own {date}, leave the preset's {date} out* | filter the preset to replace one of its types | `.parameterTypes([...autometaParameterTypes.filter((t) => t.name !== "date"), myDate])` |
| [`06-removed-v0-types`](features/06-removed-v0-types.feature): *{&lt;type&gt;} is not registered by the preset* | `{primitive}`, `{any}`, `{unknown}` are not part of the preset; compiling names the missing type | — |
| 06: *A step that still uses {&lt;type&gt;} never matches* | such steps are reported as undefined in a run | — |
| [`07-migrating-from-v0-primitive`](features/07-migrating-from-v0-primitive.feature): *One type per kind of value* | the replacements for `{primitive}`: `{int}`, `{float}`, `{string}`, `{word}`, `{boolean}`, `{date}`, each with a typed value | see [`src/steps/migration.steps.ts`](src/steps/migration.steps.ts) |
| 07: *Words stay words* / *Digits that are not numbers keep every character* | `active` / `missing` stay strings; `{word}` keeps leading zeros and long digit runs | `Given("the tracking code is {word}", ...)` |
| 07: *A narrow JSON literal type for settings that really are mixed* | a strict custom type replaces `{primitive}` where values really are mixed: `JSON.parse` decides the value | [`jsonLiteralParameterType`](src/parameter-types.ts) |
| 07: *The JSON literal type does not guess* | `active`, `missing`, `undefined`, `1,000`, `1,5`, `007` do not match | same |

### How the checks work

- Positive behaviour runs as ordinary steps through the real runner: if a type
  stopped matching, the scenario would fail with `No step definition matched`;
  if a transform changed, the handler's assertions would fail.
- "does not match any step" checks the line against every step definition of this
  runner with the runner's own parameter registry, the same check the test plan
  uses to pair a Gherkin step with a definition. Each of those outlines starts with
  a positive control (`... matches only the step ...`) so they cannot pass
  vacuously.
- Opt-in, cherry-picking, conflicts and the removed v0 types need more than one
  runner. [`src/steps/isolated-runner.steps.ts`](src/steps/isolated-runner.steps.ts)
  builds each runner with the exact builder code shown above and
  [`src/support/isolated-runner.ts`](src/support/isolated-runner.ts) runs a
  one-step scenario through it with `coordinateFeature` and
  `runScenarioExecution`, the same pipeline the Vitest and Jest integrations use.
- The suites pin `TZ=America/New_York` in their configs (and a Background step
  asserts it), so the UTC-versus-local date scenario means the same thing on every
  machine.

## Run it

```bash
pnpm --filter @autometa/examples-parameter-types-preset run test:integration   # Vitest, then Jest
pnpm --filter @autometa/examples-parameter-types-preset run features:vitest
pnpm --filter @autometa/examples-parameter-types-preset run features:jest
```

`test:integration` is picked up by the workspace `pnpm integrate` (the CI
"Integration tests" job). Build the workspace packages first (`pnpm build`).
