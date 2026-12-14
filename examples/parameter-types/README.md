# Parameter types on a suite tree

The v0 parameter types, `{boolean}`, `{bool}`, `{date}`, `{ordinal}` and `{text}`, pasted onto the root of a suite tree
as `defineParameterType` values, next to one of this example's own (`{jsonLiteral}`). The feature files describe the
behaviour in plain language, the step definitions show the code a project writes, and both fail if the behaviour changes.

The same feature files run twice, once through the Vitest plugin and once through the Jest transformer, from one
`autometa.config.ts`. No API or other services are needed.

## Adopt it

There is no preset to import. Paste the definitions you use, and register them on the node that needs them. The root is
the simplest place, because every group and module sees what the root registers
([`src/suite.ts`](src/suite.ts) does this):

```ts
import { defineParameterType, defineSuite } from "@autometa/autometa";

const colour = defineParameterType({
  name: "colour",
  regexp: /red|green|blue/,
  transformer: (text: string) => text,
});

export const root = defineSuite({ parameterTypes: [colour] });
export const { Given, When, Then } = root;
```

A step then uses `{colour}`, and its handler receives what the transformer returns. The definitions in
[`src/parameter-types.ts`](src/parameter-types.ts) are the v0 ones, written this way. A pasted definition takes `name`,
`regexp` (a `RegExp`, or a list of them) and `transformer`. The builder's `useForSnippets` and `preferForRegexpMatch` are
not options on a tree node, so none is set here.

## What this demonstrates

| Feature / scenario                                                                                                         | Behaviour it pins down                                                                                                       | Code it relies on                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`01-boolean-and-bool`](features/01-boolean-and-bool.feature): _true and false become real booleans_                       | `{boolean}` gives the handler `true` / `false` as booleans                                                                   | `Given("the {string} feature flag is {boolean}", ...)` in [`booleans.steps.ts`](src/steps/booleans.steps.ts) |
| 01: _{bool} is the same type under its v0 short name_                                                                      | `{bool}` behaves exactly like `{boolean}`                                                                                    | `Given("the newsletter opt-in is {bool}", ...)`                                                              |
| [`02-date`](features/02-date.feature): _A plain calendar date is midnight UTC_                                             | `2024-03-01` is `2024-03-01T00:00:00.000Z`; in a zone west of UTC its local day is 29 Feb, so read it with `getUTC*`         | `Given("the release is scheduled for {date}", ...)` in [`dates.steps.ts`](src/steps/dates.steps.ts)          |
| 02: _A date-time with an offset is the same instant in UTC_                                                                | `Z`, `+02:00`, `-05:00`, optional seconds and fractions all become the exact instant                                         | same step                                                                                                    |
| [`03-ordinal`](features/03-ordinal.feature): _&lt;ordinal&gt; is the number &lt;number&gt;_                                | `1st`, `2nd`, `3rd`, `4th`, `11th`, `22nd`, `103rd` become numbers                                                           | `Given("I am {ordinal} in the queue", ...)` in [`ordinals.steps.ts`](src/steps/ordinals.steps.ts)            |
| [`04-text`](features/04-text.feature): _Double and single quotes are both accepted and removed_                            | `"..."` and `'...'` both give the text without the quotes                                                                    | `When("the banner reads {text}", ...)` in [`text.steps.ts`](src/steps/text.steps.ts)                         |
| 04: _The other kind of quote needs no escaping_                                                                            | `'Say "cheese"'` and `"It's here"` keep the inner quote                                                                      | same step                                                                                                    |
| 04: _An escaped quote does not end the text and keeps its backslash_                                                       | `"Say \"cheese\""` gives `Say \"cheese\"` (escape sequences pass through unchanged)                                          | same step                                                                                                    |
| 04: _The built-in {string} removes the backslash instead_                                                                  | contrast: `{string}` gives `Say "cheese"`                                                                                    | `When("... to {string}", ...)`                                                                               |
| 04: _Empty quotes give empty text_                                                                                         | `""` gives `""`                                                                                                              | same step                                                                                                    |
| [`06-removed-v0-types`](features/06-removed-v0-types.feature): _{primitive}, {any} and {unknown} are replaced by v1 types_ | `{int}` for a whole number, `{word}` for a code, `{string}` for a quoted name, each converted                                | the recorded-table step in [`migration.steps.ts`](src/steps/migration.steps.ts)                              |
| [`07-migrating-from-v0-primitive`](features/07-migrating-from-v0-primitive.feature): _One type per kind of value_          | the replacements for `{primitive}`: `{int}`, `{float}`, `{string}`, `{word}`, `{boolean}`, `{date}`, each with a typed value | see [`migration.steps.ts`](src/steps/migration.steps.ts)                                                     |
| 07: _Words stay words_ / _Digits that are not numbers keep every character_                                                | `active` / `missing` stay strings; `{word}` keeps leading zeros and long digit runs                                          | `Given("the tracking code is {word}", ...)`                                                                  |
| 07: _A narrow JSON literal type for settings that really are mixed_                                                        | a strict custom type replaces `{primitive}` where values really are mixed: `JSON.parse` decides the value                    | [`jsonLiteralParameterType`](src/parameter-types.ts)                                                         |

The scenarios that a line must **not** match are not in these features. They are in
[`integration/fixtures`](integration/fixtures), and `autometa verify` checks them. See [What does not match](#what-does-not-match).

### State and data

The world of the builder version is now slots on the root (`state` in [`src/suite.ts`](src/suite.ts)). Each scenario
starts with them empty, and `Before` gives the flags, settings and order their first value. The order table of feature 07
and the banner's doc string are read through the options a step declares: `{ table: tableOf() }` and
`{ docString: docStringOf() }`. A feature that gives a step a table or doc string the step does not declare fails it
(AM2302, AM2309).

### Feature 05 is not here

The builder version had a feature 05 that checked opt-in, cherry-picking and conflicting names by building runners
inside the scenarios. A tree has one root, there is no runner to build, and the checks that were about the builder's
registration do not apply. Name uniqueness still holds on the tree, and it is covered by the suite-tree unit test
[`names are unique down a branch, and free across siblings (AM2502)`](../../packages/suite-tree/src/__tests__/nodes.spec.ts),
which registers a parameter type name that an ancestor already has on a group and expects the error.

### How the checks work

- Positive behaviour runs as ordinary steps through the real tree: if a type stopped matching, the scenario would fail
  with `No step definition matched`; if a transform changed, the handler's assertions would fail.
- The example has no run-time "does this line match a step?" check. Autometa does not offer one, so the features do not
  write one. Anything a line must not match is checked by `autometa verify`, which binds every step through the same
  matcher a run uses, and it runs no scenario.
- The suites pin `TZ=America/New_York` in their configs (and a Background step asserts it), so the UTC-versus-local date
  scenario means the same thing on every machine.

### What does not match

[`integration/fixtures`](integration/fixtures) holds two features that are not part of the example's own run (the default
config's `features` root is `features/`). [`configs/removed-types`](configs/removed-types) is a project of its own that
runs them: its config points at them, and its [`steps`](configs/removed-types/steps) include v0-style definitions with
the removed types in their expressions.

- [`removed-types.feature`](integration/fixtures/removed-types.feature): lines that a removed `{primitive}`, `{any}` or
  `{unknown}` would have matched. Each expression does not compile against the root, so `verify` warns (AM2106) that it
  compares as plain text, and each line is an undefined step (AM2101).
- [`not-matched.feature`](integration/fixtures/not-matched.feature): the lines the v1 types refuse, which were negative
  scenarios of features 01 to 04 and 07: `yes` or `True` for a boolean, an ISO date without a zone, `1st` written as
  `first` or `1`, unquoted text, and `active` or `1,000` for `{jsonLiteral}`. Its first scenario is a control, a line that
  does match, so the report shows that matching ran.

[`integration/removed-types.test.ts`](integration/removed-types.test.ts) runs the built `autometa verify` on
`configs/removed-types` and asserts each undefined line by file and line number, the exit code (4), and the resolved
control. It also checks that the example's own project verifies clean. The test needs `@autometa/cli` built.

## Run it

```bash
pnpm --filter @autometa/examples-parameter-types run test:integration   # Vitest, then Jest, then the verify checks
pnpm --filter @autometa/examples-parameter-types run features:vitest
pnpm --filter @autometa/examples-parameter-types run features:jest
pnpm --filter @autometa/examples-parameter-types run test:cli           # autometa verify on integration/fixtures
pnpm --filter @autometa/examples-parameter-types run type-check
```

The features run 32 scenarios under each runner. `test:integration` is picked up by the workspace `pnpm integrate` (the CI
"Integration tests" job). Build the packages it depends on first (`pnpm build`). The type-check needs their declaration
files too (`build:types`). The suite tree's type declarations use `const` type parameters, so the example uses
TypeScript 5.4.5, the same as `examples/suite-tree-cafe`.
