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
import { defineParameterType, defineSuite } from "@autometa/core";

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

| Feature / scenario                                                                                                | Behaviour it pins down                                                                                                       | Code it relies on                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [`01-boolean-and-bool`](features/01-boolean-and-bool.feature): _true and false become real booleans_              | `{boolean}` gives the handler `true` / `false` as booleans                                                                   | `Given("the {string} feature flag is {boolean}", ...)` in [`booleans.steps.ts`](src/steps/booleans.steps.ts) |
| 01: _{bool} is the same type under its v0 short name_                                                             | `{bool}` behaves exactly like `{boolean}`                                                                                    | `Given("the newsletter opt-in is {bool}", ...)`                                                              |
| 01: _"&lt;word&gt;" is not a boolean_ (yes, no, True, FALSE, 1, 0, enabled, trueish)                              | only lower-case `true` / `false` match; nothing else is coerced                                                              | the step does not match: `does not match any step`                                                           |
| [`02-date`](features/02-date.feature): _A plain calendar date is midnight UTC_                                    | `2024-03-01` is `2024-03-01T00:00:00.000Z`; in a zone west of UTC its local day is 29 Feb, so read it with `getUTC*`         | `Given("the release is scheduled for {date}", ...)` in [`dates.steps.ts`](src/steps/dates.steps.ts)          |
| 02: _A date-time with an offset is the same instant in UTC_                                                       | `Z`, `+02:00`, `-05:00`, optional seconds and fractions all become the exact instant                                         | same step                                                                                                    |
| 02: _Text that is not an ISO date with a zone does not match_                                                     | a date-time without `Z`/offset, `01/03/2024`, `1 March 2024`, `tomorrow` do not match, so no time zone is guessed            | same step                                                                                                    |
| [`03-ordinal`](features/03-ordinal.feature): _&lt;ordinal&gt; is the number &lt;number&gt;_                       | `1st`, `2nd`, `3rd`, `4th`, `11th`, `22nd`, `103rd` become numbers                                                           | `Given("I am {ordinal} in the queue", ...)` in [`ordinals.steps.ts`](src/steps/ordinals.steps.ts)            |
| 03: _"&lt;text&gt;" is not an ordinal_                                                                            | `first`, `1`, `#1`, `1 st` do not match                                                                                      | same step                                                                                                    |
| [`04-text`](features/04-text.feature): _Double and single quotes are both accepted and removed_                   | `"..."` and `'...'` both give the text without the quotes                                                                    | `When("the banner reads {text}", ...)` in [`text.steps.ts`](src/steps/text.steps.ts)                         |
| 04: _The other kind of quote needs no escaping_                                                                   | `'Say "cheese"'` and `"It's here"` keep the inner quote                                                                      | same step                                                                                                    |
| 04: _An escaped quote does not end the text and keeps its backslash_                                              | `"Say \"cheese\""` gives `Say \"cheese\"` (escape sequences pass through unchanged)                                          | same step                                                                                                    |
| 04: _The built-in {string} removes the backslash instead_                                                         | contrast: `{string}` gives `Say "cheese"`                                                                                    | `When("... to {string}", ...)`                                                                               |
| 04: _Empty quotes_ / _Unquoted text is not {text}_                                                                | `""` gives `""`; unquoted words do not match                                                                                 | same step                                                                                                    |
| [`06-removed-v0-types`](features/06-removed-v0-types.feature): _{&lt;type&gt;} is not registered_                 | `{primitive}`, `{any}`, `{unknown}` are not on the root                                                                      | `the parameter type "..." is not registered`                                                                 |
| 06: _A step that still uses {&lt;type&gt;} never matches_                                                         | such an expression cannot be compiled, so no line can match it                                                               | `compiling "..." fails with "..."`                                                                           |
| [`07-migrating-from-v0-primitive`](features/07-migrating-from-v0-primitive.feature): _One type per kind of value_ | the replacements for `{primitive}`: `{int}`, `{float}`, `{string}`, `{word}`, `{boolean}`, `{date}`, each with a typed value | see [`migration.steps.ts`](src/steps/migration.steps.ts)                                                     |
| 07: _Words stay words_ / _Digits that are not numbers keep every character_                                       | `active` / `missing` stay strings; `{word}` keeps leading zeros and long digit runs                                          | `Given("the tracking code is {word}", ...)`                                                                  |
| 07: _A narrow JSON literal type for settings that really are mixed_                                               | a strict custom type replaces `{primitive}` where values really are mixed: `JSON.parse` decides the value                    | [`jsonLiteralParameterType`](src/parameter-types.ts)                                                         |
| 07: _The JSON literal type does not guess_                                                                        | `active`, `missing`, `undefined`, `1,000`, `1,5`, `007` do not match                                                         | same                                                                                                         |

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
- `does not match any step` checks the line against every step of the tree, with the root's own parameter types
  (`readNode(root)`) and the same cucumber-expressions matching the test plan uses to pair a Gherkin step with a
  definition. Each of those outlines starts with a positive control (`... matches only the step ...`), so it cannot pass
  vacuously. The control is in [`matching.steps.ts`](src/steps/matching.steps.ts).
- The v0 types that were removed are checked against the root's registry, and the compile error of an expression that
  names one. The builder version also ran such a step through an isolated runner to see `No step definition matched`;
  this example does not do that, because a probe runner per scenario is the builder's way of working.
- The suites pin `TZ=America/New_York` in their configs (and a Background step asserts it), so the UTC-versus-local date
  scenario means the same thing on every machine.

## Run it

```bash
pnpm --filter @autometa/examples-parameter-types run test:integration   # Vitest, then Jest
pnpm --filter @autometa/examples-parameter-types run features:vitest
pnpm --filter @autometa/examples-parameter-types run features:jest
pnpm --filter @autometa/examples-parameter-types run type-check
```

The features run 58 scenarios under each runner. `test:integration` is picked up by the workspace `pnpm integrate` (the CI
"Integration tests" job). Build the packages it depends on first (`pnpm build`). The type-check needs their declaration
files too (`build:types`). The suite tree's type declarations use `const` type parameters, so the example uses
TypeScript 5.4.5, the same as `examples/suite-tree-cafe`.
