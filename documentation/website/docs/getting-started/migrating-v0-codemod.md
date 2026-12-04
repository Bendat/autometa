---
sidebar_position: 7
---

# Migrating from v0 with the codemod

`@autometa/codemod` rewrites a v0 suite (the legacy `@autometa/runner` 0.x line) to the redesigned v1 API. You run it once, review the diff, and fix a short list of leftovers by hand.

:::note More rules arrive as the redesign settles
The v1 API is still being designed. The codemod ships the rules whose target shape is already decided, and each new rule lands when its part of the design settles. Today that is hook names and parameter type keys. Step handler signatures, scenario state, imports, services and assertions are not covered yet, so a run will not finish a migration on its own. Run it again after upgrading the codemod to pick up the new rules, since every rule is safe to repeat.
:::

## Install and run

Run it from the root of the suite, once, through your package manager:

```bash
pnpm dlx @autometa/codemod v0-to-v1 "src/**/*.ts" --dry-run
```

Or add it as a dev dependency and call the bin directly:

```bash
pnpm add -D @autometa/codemod
pnpm exec autometa-codemod v0-to-v1 "src/**/*.ts" --dry-run
```

The command takes one or more globs, relative to the current directory. Put `!` in front of a glob to exclude files, for example `"!**/generated/**"`. `node_modules` and `.d.ts` files are always skipped.

| Option | Meaning |
| --- | --- |
| `--dry-run` | Print a unified diff and leave every file untouched. |
| `--only <rules>` | Run only these rules (comma-separated, or repeat the flag). |
| `--list-rules` | List every rule, the decision it implements and what it does, then exit. |
| `--report text\|json` | Leftovers report format. `text` is the default. |
| `--tsconfig <path>` | Load compiler options from this tsconfig. Without it the codemod reads just the files your globs match. |
| `--strict` | Exit with code 4 when leftovers are found. |

### Exit codes

The codes follow the shared Autometa table.

| Code | Meaning |
| --- | --- |
| `0` | Success. Leftovers do not change this unless you pass `--strict`. |
| `2` | Usage error: an unknown rule, no globs, no files matched, or an invalid option. |
| `3` | Load error: the tsconfig or a file could not be loaded. |
| `4` | Leftovers were found and `--strict` is set. |

## Dry run first

`--dry-run` prints what would change, then the leftovers report. This diff comes from the v0 API example at the `@autometa/runner@0.6.4` tag:

```diff
--- a/__examples__/api-tests-example/src/controllers/product/product.params.ts
+++ b/__examples__/api-tests-example/src/controllers/product/product.params.ts
@@ -9,18 +9,18 @@
 defineParameterType(
   {
     name: "builder:product",
-    regex: [/'([^']*)'/, /"([^"]*)"/],
-    transform: (value) => new ProductBuilder().title(value),
+    regexp: [/'([^']*)'/, /"([^"]*)"/],
+    transformer: (value) => new ProductBuilder().title(value),
   },
```

Run again without `--dry-run` to write the files. Commit before you do, so `git diff` shows the change and `git checkout .` undoes it.

Running the codemod a second time changes nothing, so it is safe to repeat in CI or after merging a branch that still has v0 code.

## Run one rule at a time

Every rule has a name, and `--only` runs just those:

```bash
pnpm exec autometa-codemod v0-to-v1 "src/**/*.ts" --only hook-names
pnpm exec autometa-codemod v0-to-v1 "src/**/*.ts" --only hook-names,parameter-type-keys
```

Rules always run in a fixed order, whatever order you list them in. `--list-rules` prints the current set:

```text
hook-names           D-27   Rename hooks to Cucumber's names: BeforeScenario/AfterScenario to Before/After, and v0 Setup/Teardown to BeforeAll/AfterAll.
parameter-type-keys  D-27   Rename defineParameterType keys to the cucumber-js shape: regex to regexp, transform to transformer.
```

The second column is the design decision the rule implements.

## The leftovers report

A rule only rewrites a site when the result is certain. Everything else stays as it was and is listed with its file, line, column, a code and the reason, so the remaining manual work is explicit:

```text
Rules: hook-names, parameter-type-keys
Scanned 2 file(s), would change 1.
  src/params.ts

Leftovers: 5 site(s) need a manual change.
  src/hooks.ts:5:3  AM9001  [hook-names]  BeforeRule has no decided v1 hook yet. Left as it is.
  src/params.ts:7:3  AM9011  [parameter-type-keys]  v0 passed the app as the transformer's last argument. In v1 `this` is the world; rewrite the second parameter.
  src/params.ts:13:3  AM9010  [parameter-type-keys]  The "type" key has no cucumber-js equivalent. Replace it with a transformer.
```

Line numbers are the same before and after, because the shipped rules never add or remove lines.

`--report json` prints the same information for scripts. With `--dry-run` it also carries the diff:

```json
{
  "dryRun": true,
  "rules": ["hook-names", "parameter-type-keys"],
  "scanned": 2,
  "changed": ["src/params.ts"],
  "leftovers": [
    {
      "code": "AM9001",
      "message": "BeforeRule has no decided v1 hook yet. Left as it is.",
      "rule": "hook-names",
      "file": "src/hooks.ts",
      "line": 5,
      "column": 3
    }
  ],
  "diff": "--- a/src/params.ts\n+++ b/src/params.ts\n..."
}
```

Add `--strict` to a CI step when you want a non-zero exit while leftovers remain.

### Leftover codes

Codes sit in the `AM9` range (migration and codemod). The numbers are placeholders until the error code registry is written.

| Code | Rule | Meaning |
| --- | --- | --- |
| `AM9001` | `hook-names` | A v0 hook scope with no decided v1 hook (`BeforeScenarioOutline`, `AfterScenarioOutline`, `BeforeExamples`, `AfterExamples`, `BeforeRule`, `AfterRule`). |
| `AM9002` | `hook-names` | `Setup` or `Teardown` used inside a `Feature` or `Rule` callback. |
| `AM9010` | `parameter-type-keys` | A `type` or `primitive` key, which cucumber-js has no equivalent for. |
| `AM9011` | `parameter-type-keys` | A transformer that takes v0's `app` as a second parameter. |
| `AM9012` | `parameter-type-keys` | A definition that is not an object literal (a variable or spread), so its keys cannot be checked. |
| `AM9013` | `parameter-type-keys` | Two keys that map to the same new key, such as `regex` next to `regexpPattern`. |

## Rules

The examples below are the rule fixtures, which the test suite runs on every change, so they cannot drift from what the codemod does. Only imports from `@autometa/*` packages are touched. A function that merely shares a name with a hook, imported from your own module, is left alone.

### `hook-names`

Hooks use Cucumber's names: `Before` and `After` per scenario, `BeforeAll` and `AfterAll` per worker. The release candidate's `BeforeScenario` and `AfterScenario` are dropped with no alias, so the rule renames them. `BeforeFeature` and `AfterFeature` stay, because once per feature file is a scope cucumber-js lacks.

```ts
// before
import { Given, BeforeScenario, AfterScenario } from "@autometa/runner";

BeforeScenario(async ({ app }) => {
  await app.db.reset();
});

AfterScenario(async ({ app }) => {
  await app.db.close();
});
```

```ts
// after
import { Given, Before, After } from "@autometa/runner";

Before(async ({ app }) => {
  await app.db.reset();
});

After(async ({ app }) => {
  await app.db.close();
});
```

v0's `Setup` and `Teardown`, called at the top of a step file, ran once around all scenarios. They become `BeforeAll` and `AfterAll`:

```ts
// before
import { Setup, Teardown, BeforeFeature, AfterFeature } from "@autometa/runner";

Setup(async () => {
  await startServer();
});

Teardown(async () => {
  await stopServer();
});
```

```ts
// after
import { BeforeAll, AfterAll, BeforeFeature, AfterFeature } from "@autometa/runner";

BeforeAll(async () => {
  await startServer();
});

AfterAll(async () => {
  await stopServer();
});
```

An aliased import keeps its alias, and an import that already includes the new name is merged:

```ts
// before
import { BeforeScenario as Reset } from "@autometa/runner";
import { Before, BeforeScenario } from "@autometa/runner";

// after
import { Before as Reset } from "@autometa/runner";
import { Before } from "@autometa/runner";
```

Left alone, with a leftover: `Setup` and `Teardown` inside a `Feature` or `Rule` callback (`AM9002`), because v0 scoped them there and v1 has no matching hook, and the scopes that have no decided v1 hook yet (`AM9001`):

```ts
import { Feature, Setup, BeforeRule, AfterExamples } from "@autometa/runner";

Feature("orders", () => {
  Setup(() => {});       // src/hooks.ts:4:3  AM9002
  BeforeRule(() => {});  // src/hooks.ts:5:3  AM9001
});

AfterExamples(() => {}); // src/hooks.ts:8:1  AM9001
```

### `parameter-type-keys`

Parameter types use the cucumber-js shape, `defineParameterType({ name, regexp, transformer })`. v0's call is close, so the rule renames `regex` to `regexp` and `transform` to `transformer`. It also renames v0's deprecated `regexpPattern` to `regexp`.

```ts
// before
import { defineParameterType } from "@autometa/runner";

defineParameterType({
  name: "color",
  regex: /red|blue|yellow/,
  transform: (value: string) => Color(value),
});

defineParameterType({
  name: "shade",
  regex: [/light/, /dark/],
  transform(value: string) {
    return value.toUpperCase();
  },
});
```

```ts
// after
import { defineParameterType } from "@autometa/runner";

defineParameterType({
  name: "color",
  regexp: /red|blue|yellow/,
  transformer: (value: string) => Color(value),
});

defineParameterType({
  name: "shade",
  regexp: [/light/, /dark/],
  transformer(value: string) {
    return value.toUpperCase();
  },
});
```

`defineParameterType` accepts several definitions in one call, and a shorthand `regex` property is expanded:

```ts
// before
const regex = /\d+ items?/;

defineParameterType(
  { name: "count", regexpPattern: /\d+/, transform: Number },
  { name: "items", regex, transform: (text: string) => parseInt(text, 10) }
);

// after
const regex = /\d+ items?/;

defineParameterType(
  { name: "count", regexp: /\d+/, transformer: Number },
  { name: "items", regexp: regex, transformer: (text: string) => parseInt(text, 10) }
);
```

Left alone, with a leftover:

```ts
defineParameterType({
  name: "money",
  regexp: /\$\d+/,
  // AM9011: v0 passed the app as the last argument; in v1 `this` is the world.
  transformer: (value: string, app) => app.currency.parse(value),
});

defineParameterType({
  name: "user",
  regexp: /\w+/,
  type: User, // AM9010: no cucumber-js equivalent, write a transformer
});

defineParameterType(shared); // AM9012: not an object literal
```

The keys are renamed in the first example even though the transformer needs a hand edit, so the rest of the definition is already in the new shape when you open it.

## Not covered yet

- **Table accessors.** The matrix table and `getCell` are deprecated in favour of the `DataTable` accessors, but there is no rule yet. `getCell` coerces cell values by default (`"3"` becomes `3`) and its row index counts data rows, while `DataTable` cells stay strings and `cell(r, c)` counts grid rows. A mechanical rewrite would change behaviour silently, so the replacement is left to you. See [data tables](../reference/data-tables.md) for the mapping.
- **Step handlers, scenario state, imports, services and assertions.** Each arrives as its part of the redesign is decided.

See also [Migrating to v1](./migration-v1.md) for the configuration and runner changes.
