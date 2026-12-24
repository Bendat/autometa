# Gherkin

## 1.0.0

### Major Changes

- 15e4d84f5: refactor(errors)!: the step-data errors extend `DiagnosticError` (D-115), and `StepDataDefinitionError` is no longer a `TypeError`

  Breaking:

  - `StepDataDefinitionError` (AM2313, a table or doc-string definition that is not valid) extends `DiagnosticError` and is not a `TypeError` (this amends the earlier decision that kept it one). Its message is unchanged. Catch it with `isDiagnosticError` (from `@autometa/errors`), or with `instanceof StepDataDefinitionError` in this package.
  - `StepDataError` (AM2301 to AM3303) extends `DiagnosticError`. Its message is unchanged (`AM2305: ...`); `detail` is the text after the code.
  - The package depends on `@autometa/errors`.

- 605c0fbe2: A pickle step's `type` was `"action"` for every `And`, `But` and `*`. `And` and `But` now take the type of the step before
  them and `*` is `"unknown"`, as in Cucumber's own pickle compiler, so `SimplePickleStep.type` has a fourth value,
  `"unknown"`. The rule is exported as `resolveStepTypes(steps)`.
- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.
- 39896e93e: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

  This release candidate includes:

  **Breaking Changes:**

  - Complete v1 rewrite with new architecture and API
  - HTTP package breaking changes (now v2)

  **Fixes:**

  - `dto-builder`: Omit undefined validator in extend config
  - `dto-builder`: Factory extend with defaults and methods support
  - `test-builder`: Avoid non-null assertions in edit distance calculation
  - `assertions`: Move HTTP matcher placeholder out of test files
  - `runner`: Make JSON.stringify(world) safe
  - `http`: Avoid double query serialization in axios transport

  **Improvements:**

  - `testrail-cucumber`: Harden Gherkin parsing and attach rule metadata
  - `cli`: Improve test stability (ANSI color handling, control regex)
  - `bind-decorator`: Add error case test coverage to meet 90% threshold
  - Build stability: Isolated tsbuildinfo for type builds
  - CI workflows: Fixed shell quoting in version detection across all workflows
  - Examples: Align tsconfigs and use this-bound step functions

  **Documentation:**

  - Expanded lifecycle and runtime architecture docs
  - New discovery and from-scratch getting started guides
  - Updated configuration and HTTP client reference

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 5b1e84a01: Add `DataTable`, a grid of strings with cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()` (same behaviour) and Cucumber-JVM's `row(i)`, `column(i | header)`, `cell(row, column)`, `subTable(fromRow, fromColumn, toRow?, toColumn?)`, `height`, `width` and `isEmpty`. Numbers are grid positions: the header row is row 0, as in `raw()`. Add `hashesBy(keyColumn?)`, which keys each body row by one column (it replaces the matrix table and `getCell`), and `asInstances(Class, { headerMap, strict })`. `createDataTable(raw, { transpose: true })` reads a vertical key/value table. Out-of-range access, unknown headers and duplicate keys throw errors that name the call and the table's size. Cells are never coerced.

  `MatrixTable`, the `"matrix"` shape of `createTable`, and `getCell` / `getCellOrThrow` on the horizontal, vertical and matrix tables are now marked `@deprecated` with a pointer to `hashesBy()`. Nothing was removed.

- fad9ab442: `tableOf`'s `extraColumns` option takes a cell type as well as `"error"` and `"ignore"`: every column the spec does not name is read with it. A table whose columns are not known in advance, such as a `| field | value |` table of any fields, reads as typed values with the markers applied: `tableOf({}, { extraColumns: "json" })` gives rows of `Record<string, unknown>` (`#null` is `null`, and `#notpresent` leaves the key out), and with `{ transpose: true }` a vertical table is one record. The type is a built-in name, a runner's parameter-type name, a parameter type or a Standard Schema, as for a named column; a named column keeps its own type, and the row is `RowOf<S> & Record<string, T>`. An unnamed column's key is its header as written. A misspelt type name is a compile error. The plan's header check (`autometa verify`) reports no `AM2304` for an unnamed column of such a step, and still reports a missing declared column (`AM2303`) and a repeated key (`AM2312`). `@autometa/suite-tree` and `@autometa/runner` pass the new option through their `tableOf`. `defineTableType({ extraColumns })` takes exactly what `tableOf` takes: its `entry` converter is given the open row, `{ id: number } & Record<string, unknown>` for `columns: { id: "int" }` and `extraColumns: "json"`. `TableSpecInternals.extraColumns` is now `"error" | "ignore" | { type }`.
- 018f686e4: `SimplePickleFeatureRef` gains an optional `uri` (the feature file path), populated by the pickle generator. Feature events and pickles now expose `feature.uri`.
- 39a36a488: Add `tableOf`, `docStringOf`, `defineTableType` and `defineDocStringType`, the declarations a step uses to type its table and doc string.

  - `tableOf({ drink: "string", shots: "int" })` types `hashes()`, `column(name)` and `hashesBy(name)`. A header matches a key as written or in camelCase, a column can name its `header`, be `optional`, or take a parameter-type name, a parameter type as a value, or any Standard Schema. `tableOf()` declares a table of strings, `.optional()` lets a step run without one, and `tableOf.schema(S)` validates each row with one schema. A column the spec does not name is an error with a did-you-mean unless the spec says `{ extraColumns: "ignore" }`.
  - An empty cell stays `""` in an untyped table and a `string` column, is `undefined` in an optional column, and is an error naming the cell in any other required typed column. A cell is matched as a whole.
  - `defineTableType` registers an entry, row or whole-table converter (Cucumber-JVM's `@DataTableType`), passed as the step's table declaration; the converted result is `table.value`.
  - `docStringOf()`, `docStringOf({ contentType })`, `docStringOf.json()` and `docStringOf.json(S)` give a typed `docString.content`, `docString.contentType` and `docString.value`; `defineDocStringType` registers a transformer or a JSON schema.
  - `resolveTable` and `resolveDocString` read a table or doc string through its declaration. Failures are `StepDataError`s with stable codes (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that name the cell, row and column.
  - Adds `StandardSchemaV1` and its helpers; Autometa depends on no schema library.

- b124a885e: `STEP_DATA_ERROR_CODES` has `tableNotDeclared` (`AM2302`: the feature gives a table to a step that declares none) and `docStringNotDeclared` (`AM2309`, which a missing declared doc string already used: the feature gives a doc string to a step that declares none). `TableType` and `DocStringType` (what `defineTableType` and `defineDocStringType` return) gain an `Opt` type parameter, and their `optional()` returns the same named type, so a registered type that is optional is still checked against the node that must register it.
- 88baf72cf: Parse with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. A step can now carry both a data table and a doc string, written in either order: `SimpleStep` has `dataTable` and `docString`, the pickle step has `dataTable` and `docString`, and `simpleToAst` fills both on the Cucumber AST step. Comments inside the description of a feature, rule, background, scenario, outline or examples block parse and stay out of the description. `simpleToGherkin` now writes the doc string media type after the opening `"""`.

  The two Cucumber packages are ESM-only, so they are bundled into `dist/index.js` and `dist/index.cjs`. `require("@autometa/gherkin")` keeps working on Node releases that cannot `require()` an ES module. `@cucumber/messages` stays a dependency because the declarations reference its types.

- 8ee6e82c2: `#null` and `#notpresent` work as the whole value of any field of a request: `#null` is sent as `null`, and `#notpresent` leaves the field out of an object, or the element out of an array. `\#null` and `\#notpresent` are those words as text, and `#fff` or `#nullable` are text like any other. They are read in a JSON doc string and a `.json` payload file (a text body is sent as written), and in a mapped step's `body`, `path`, `query` and `headers` templates and step tables, once, where they are written: each becomes a value of its own (`null`, or "not there") and no text is read again, so what a placeholder makes (an argument, an environment value) and a quoted `"#null"` stay text. A step table is read once for the whole step: a column type of your own runs once for each cell, and code that is handed the table sees `null` for `#null` and no key for `#notpresent`. A function in a placeholder (`functions`) can leave a field out by answering with `absent`, which `@autometa/http/steps` (and `@autometa/autometa/http/steps`) exports. A mapped step's table column typed `json` (`table.types`) now reads its cells by the same rule as every `json` column: `#null`, `#notpresent`, a JSON value, or else the text as written. A bare word such as `latte` is the text and no longer `AM4505`; an object, array or quoted string that is not valid JSON still is.

  New technical step `Given the request body is the file {string} with:` takes a two-column table of paths and values, applied in order to the file once its placeholders are filled in, so one payload file serves many cases. A value is read as `#null`, `#notpresent`, a whole placeholder (which keeps its type), a JSON number, `true`, `false`, a JSON string in double quotes, an object or an array, or else as the text as written. A value that is an object, an array or a quoted string and is not valid JSON is `AM4505`.

  `@autometa/gherkin` adds a built-in table column type `json` with the same cell rule: `tableOf({ drink: "json" })`. The row's key is optional and its type is `unknown`, because a cell of `#notpresent` leaves the key out of the row, and a cell that is an object, an array or a quoted string and is not valid JSON is `AM2305`. A runner that registers a parameter type called `json` reads the cells itself. `@autometa/gherkin` also exports `absent`, `isAbsent`, `nullMarker`, `isNullMarker`, `readJsonCell`, `parseJsonCell`, `readMarker` and `plainValue`, which the HTTP steps share, so a suite needs no words of its own for "missing" or "blank". `@autometa/http` now depends on `@autometa/gherkin`, which it already reached through `@autometa/assertions`.

- dc81f1cfa: `@autometa/messages` has two new entry points. `@autometa/messages/view` holds the **scenario view**, a plain-data record of one scenario (its place, its attempts, and for each attempt every step and hook with status, duration, location, error, log entries and attachments), and `createScenarioViews`, a listener for `registerTestListener` that builds one view for each scenario from the events and calls you when the scenario is over. `@autometa/messages/terminal` holds `createTerminalReport`, the one renderer that lays a view out for a terminal: a scenario that passed is one line, and one that did not pass lists its steps with the error printed under the step that failed. `AUTOMETA_STACK=full` prints every stack frame. See the new reference page "Terminal output" and the new events section "One result per scenario".

  `@autometa/gherkin`: `SimplePickleFeatureRef`, `SimplePickleRuleRef` and `SimplePickleScenarioRef` gain an optional `keyword`, the word as written in the feature file (so a German feature shows `Funktionalität:` and not `Feature:`). The pickle generator fills it in; an absent keyword reads as the English word.

- 1bd3dbe54: feat: add explicit table keys mapping and class/instance table option providers
- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- 3bcffc028: A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
- 83e7efb78: A `Rule`'s Background steps are now in the pickles of its scenarios and outline rows, after the Feature's Background, as
  in Cucumber's own pickle compiler. They ran before, but had no step events, attachments made in them went to the scenario
  rather than the step, and the Messages stream could not match the scenario to its Gherkin, so the report showed its steps
  without keywords or lines and left the Rule's Background out.
- 2c356adfd: `generatePickles` now expands a Scenario Outline inside a `Rule` into one pickle per Examples row (it was emitted as a single unexpanded scenario). A row's pickle tags now include the Examples tags, as in Cucumber's own pickle compiler, for outlines at the top level and inside rules.
- 5462ca51f: `DataTable` accessor misuse (an index outside the table, a missing or repeated header, a bad `subTable` range, `rowsHash()` on a table that is not two columns wide) now throws a `StepDataError` with code `AM3303`, instead of a plain `RangeError` or `Error`. The out-of-range message gives the valid rows and columns with an en dash: `AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2).`
- 8e582d99e: A typed table's `column(key)` and `hashesBy(key)` read only a row's own keys. A key the row leaves out (`#notpresent`) that is also a name on `Object.prototype`, such as `constructor`, `toString` or `__proto__`, now reads as `undefined`, as any other absent key does, and not as the object's inherited member. A declared column called `__proto__` keeps its value.
- c341ae79b: Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).
- 202ccae63: Test helpers are no longer published.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [194871e06]
- Updated dependencies [606deadc7]
- Updated dependencies [c341ae79b]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
- Updated dependencies [39896e93e]
  - @autometa/errors@1.0.0

## 1.0.0-rc.3

### Major Changes

- 15e4d84f5: refactor(errors)!: the step-data errors extend `DiagnosticError` (D-115), and `StepDataDefinitionError` is no longer a `TypeError`

  Breaking:

  - `StepDataDefinitionError` (AM2313, a table or doc-string definition that is not valid) extends `DiagnosticError` and is not a `TypeError` (this amends the earlier decision that kept it one). Its message is unchanged. Catch it with `isDiagnosticError` (from `@autometa/errors`), or with `instanceof StepDataDefinitionError` in this package.
  - `StepDataError` (AM2301 to AM3303) extends `DiagnosticError`. Its message is unchanged (`AM2305: ...`); `detail` is the text after the code.
  - The package depends on `@autometa/errors`.

- 605c0fbe2: A pickle step's `type` was `"action"` for every `And`, `But` and `*`. `And` and `But` now take the type of the step before
  them and `*` is `"unknown"`, as in Cucumber's own pickle compiler, so `SimplePickleStep.type` has a fourth value,
  `"unknown"`. The rule is exported as `resolveStepTypes(steps)`.
- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.
- 7fceebdc9: Nine registered symbols now take the one naming of the packages: `@autometa/<package>/<kebab-name>`. The gherkin table and doc-string specs are `@autometa/gherkin/table-spec` and `@autometa/gherkin/doc-string-spec`; the pending scenario error is `@autometa/executor/pending`; the step data carriers are `@autometa/executor/step-data-table`, `step-doc-string`, `step-doc-string-media-type`, `step-runtime` and `step-metadata`; the gherkin error context is `@autometa/errors/gherkin-context`. **Breaking:** a copy that predates this release does not recognise the renamed symbols, so a table or doc-string spec, a pending marker or a step's data made by one release is not seen by the other. Upgrade the Autometa packages together, as for the shared-state change.

### Minor Changes

- 1dde2163b: A scenario with no steps of its own is skipped with the reason `no-steps`, on every runner, instead of passing. Its hooks do not run, its fixtures are not built and the Background is not added to it (its pickle has no steps, as in Gherkin's own compiler). The scenario's events carry `status: "skipped"` and `reason: "no-steps"`, and its scenario-outcome attachment is `{ "version": 1, "status": "skipped", "reason": "no-steps" }`; the media type stays version 1, and a reader treats a reason it does not know as a reason. The standalone runtime prints it with `○` and `Reason: no-steps`. A Rule with no scenario and a Scenario Outline with no example rows are no longer declared to the runner, so Vitest and Jest stop failing the file for them.

  **Breaking, in what a run reports.** A scenario that was `passed` is now `skipped`: counts move from passed to skipped, its hooks and its Background no longer run, and an exhaustive `switch` over `ScenarioSkipReason` gains a case. The executor's `test` runtime gains an optional `skipWithReason(title, reason)`, which the standalone runtime implements. `@autometa/project`'s conformance kit gains the `behaviour/no-steps` project.

- 5b1e84a01: Add `DataTable`, a grid of strings with cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()` (same behaviour) and Cucumber-JVM's `row(i)`, `column(i | header)`, `cell(row, column)`, `subTable(fromRow, fromColumn, toRow?, toColumn?)`, `height`, `width` and `isEmpty`. Numbers are grid positions: the header row is row 0, as in `raw()`. Add `hashesBy(keyColumn?)`, which keys each body row by one column (it replaces the matrix table and `getCell`), and `asInstances(Class, { headerMap, strict })`. `createDataTable(raw, { transpose: true })` reads a vertical key/value table. Out-of-range access, unknown headers and duplicate keys throw errors that name the call and the table's size. Cells are never coerced.

  `MatrixTable`, the `"matrix"` shape of `createTable`, and `getCell` / `getCellOrThrow` on the horizontal, vertical and matrix tables are now marked `@deprecated` with a pointer to `hashesBy()`. Nothing was removed.

- fad9ab442: `tableOf`'s `extraColumns` option takes a cell type as well as `"error"` and `"ignore"`: every column the spec does not name is read with it. A table whose columns are not known in advance, such as a `| field | value |` table of any fields, reads as typed values with the markers applied: `tableOf({}, { extraColumns: "json" })` gives rows of `Record<string, unknown>` (`#null` is `null`, and `#notpresent` leaves the key out), and with `{ transpose: true }` a vertical table is one record. The type is a built-in name, a runner's parameter-type name, a parameter type or a Standard Schema, as for a named column; a named column keeps its own type, and the row is `RowOf<S> & Record<string, T>`. An unnamed column's key is its header as written. A misspelt type name is a compile error. The plan's header check (`autometa verify`) reports no `AM2304` for an unnamed column of such a step, and still reports a missing declared column (`AM2303`) and a repeated key (`AM2312`). `@autometa/suite-tree` and `@autometa/runner` pass the new option through their `tableOf`. `defineTableType({ extraColumns })` takes exactly what `tableOf` takes: its `entry` converter is given the open row, `{ id: number } & Record<string, unknown>` for `columns: { id: "int" }` and `extraColumns: "json"`. `TableSpecInternals.extraColumns` is now `"error" | "ignore" | { type }`.
- 018f686e4: `SimplePickleFeatureRef` gains an optional `uri` (the feature file path), populated by the pickle generator. Feature events and pickles now expose `feature.uri`.
- 39a36a488: Add `tableOf`, `docStringOf`, `defineTableType` and `defineDocStringType`, the declarations a step uses to type its table and doc string.

  - `tableOf({ drink: "string", shots: "int" })` types `hashes()`, `column(name)` and `hashesBy(name)`. A header matches a key as written or in camelCase, a column can name its `header`, be `optional`, or take a parameter-type name, a parameter type as a value, or any Standard Schema. `tableOf()` declares a table of strings, `.optional()` lets a step run without one, and `tableOf.schema(S)` validates each row with one schema. A column the spec does not name is an error with a did-you-mean unless the spec says `{ extraColumns: "ignore" }`.
  - An empty cell stays `""` in an untyped table and a `string` column, is `undefined` in an optional column, and is an error naming the cell in any other required typed column. A cell is matched as a whole.
  - `defineTableType` registers an entry, row or whole-table converter (Cucumber-JVM's `@DataTableType`), passed as the step's table declaration; the converted result is `table.value`.
  - `docStringOf()`, `docStringOf({ contentType })`, `docStringOf.json()` and `docStringOf.json(S)` give a typed `docString.content`, `docString.contentType` and `docString.value`; `defineDocStringType` registers a transformer or a JSON schema.
  - `resolveTable` and `resolveDocString` read a table or doc string through its declaration. Failures are `StepDataError`s with stable codes (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that name the cell, row and column.
  - Adds `StandardSchemaV1` and its helpers; Autometa depends on no schema library.

- b124a885e: `STEP_DATA_ERROR_CODES` has `tableNotDeclared` (`AM2302`: the feature gives a table to a step that declares none) and `docStringNotDeclared` (`AM2309`, which a missing declared doc string already used: the feature gives a doc string to a step that declares none). `TableType` and `DocStringType` (what `defineTableType` and `defineDocStringType` return) gain an `Opt` type parameter, and their `optional()` returns the same named type, so a registered type that is optional is still checked against the node that must register it.
- 88baf72cf: Parse with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. A step can now carry both a data table and a doc string, written in either order: `SimpleStep` has `dataTable` and `docString`, the pickle step has `dataTable` and `docString`, and `simpleToAst` fills both on the Cucumber AST step. Comments inside the description of a feature, rule, background, scenario, outline or examples block parse and stay out of the description. `simpleToGherkin` now writes the doc string media type after the opening `"""`.

  The two Cucumber packages are ESM-only, so they are bundled into `dist/index.js` and `dist/index.cjs`. `require("@autometa/gherkin")` keeps working on Node releases that cannot `require()` an ES module. `@cucumber/messages` stays a dependency because the declarations reference its types.

- 8ee6e82c2: `#null` and `#notpresent` work as the whole value of any field of a request: `#null` is sent as `null`, and `#notpresent` leaves the field out of an object, or the element out of an array. `\#null` and `\#notpresent` are those words as text, and `#fff` or `#nullable` are text like any other. They are read in a JSON doc string and a `.json` payload file (a text body is sent as written), and in a mapped step's `body`, `path`, `query` and `headers` templates and step tables, once, where they are written: each becomes a value of its own (`null`, or "not there") and no text is read again, so what a placeholder makes (an argument, an environment value) and a quoted `"#null"` stay text. A step table is read once for the whole step: a column type of your own runs once for each cell, and code that is handed the table sees `null` for `#null` and no key for `#notpresent`. A function in a placeholder (`functions`) can leave a field out by answering with `absent`, which `@autometa/http/steps` (and `@autometa/autometa/http/steps`) exports. A mapped step's table column typed `json` (`table.types`) now reads its cells by the same rule as every `json` column: `#null`, `#notpresent`, a JSON value, or else the text as written. A bare word such as `latte` is the text and no longer `AM4505`; an object, array or quoted string that is not valid JSON still is.

  New technical step `Given the request body is the file {string} with:` takes a two-column table of paths and values, applied in order to the file once its placeholders are filled in, so one payload file serves many cases. A value is read as `#null`, `#notpresent`, a whole placeholder (which keeps its type), a JSON number, `true`, `false`, a JSON string in double quotes, an object or an array, or else as the text as written. A value that is an object, an array or a quoted string and is not valid JSON is `AM4505`.

  `@autometa/gherkin` adds a built-in table column type `json` with the same cell rule: `tableOf({ drink: "json" })`. The row's key is optional and its type is `unknown`, because a cell of `#notpresent` leaves the key out of the row, and a cell that is an object, an array or a quoted string and is not valid JSON is `AM2305`. A runner that registers a parameter type called `json` reads the cells itself. `@autometa/gherkin` also exports `absent`, `isAbsent`, `nullMarker`, `isNullMarker`, `readJsonCell`, `parseJsonCell`, `readMarker` and `plainValue`, which the HTTP steps share, so a suite needs no words of its own for "missing" or "blank". `@autometa/http` now depends on `@autometa/gherkin`, which it already reached through `@autometa/assertions`.

- dc81f1cfa: `@autometa/messages` has two new entry points. `@autometa/messages/view` holds the **scenario view**, a plain-data record of one scenario (its place, its attempts, and for each attempt every step and hook with status, duration, location, error, log entries and attachments), and `createScenarioViews`, a listener for `registerTestListener` that builds one view for each scenario from the events and calls you when the scenario is over. `@autometa/messages/terminal` holds `createTerminalReport`, the one renderer that lays a view out for a terminal: a scenario that passed is one line, and one that did not pass lists its steps with the error printed under the step that failed. `AUTOMETA_STACK=full` prints every stack frame. See the new reference page "Terminal output" and the new events section "One result per scenario".

  `@autometa/gherkin`: `SimplePickleFeatureRef`, `SimplePickleRuleRef` and `SimplePickleScenarioRef` gain an optional `keyword`, the word as written in the feature file (so a German feature shows `Funktionalität:` and not `Feature:`). The pickle generator fills it in; an absent keyword reads as the English word.

- a70fb8723: `autometa verify`, `autometa steps` and the plan now check a feature table's header against the columns its step declares, before a run, on a suite-tree project. A header no declared column reads is `AM2304`, a declared column with no header is `AM2303`, and two headers for one column are `AM2312`. Each is an error at the feature file's line with the code and message the step's start gives, wherever the step is defined (the root node or a group's module node, scoped or global step visibility, groups declared or discovered); `verify` exits 4. The plan checked only whether a table was present before, so a table with an undeclared column passed `verify` and failed when the step ran. A cell that does not fit its column's type is still found when the step runs, and a table whose header is an outline's `<placeholder>` is left to the run. `@autometa/gherkin` exports `checkTableHeader`, `@autometa/project` exports `AM2303`, `AM2304` and `AM2312` and records `tableHeader` on a model's `ScenarioStep`, and the steps report counts these findings under `stepData`. A project whose tables do not fit their steps, which passed `verify` before, now fails it.

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/autometa` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 0c8261b34: The built files of every package now carry source maps that lead back to the right lines of the source. They were tens of lines off, because the shared build configuration ran Rollup over each bundle after esbuild (`treeshake: true`) and the maps Rollup wrote did not follow the code it moved. A code frame, the `Step definition file:line` of a failing step, a hook's call site and the stack of an error read from an installed package could name a neighbouring line. The build now leaves Rollup out (esbuild still drops what a bundle does not use) and shims `import.meta.url` in the `.cjs` files, so the output differs from before only in being a little larger (a few percent for most packages) and in the maps being correct. `@autometa/executor` and `@autometa/project` also find the tag-expression parser in the CommonJS build, where the package hands over its own `module.exports` as `default`.
- 897d8a142: Doc comments no longer cut an editor hover or the API reference short at a tag name. A tag name written in a comment, such as an `@` in a tag expression, is now in its own code span, so the description reads in full. Only comment text changed; no behaviour changes.
- 8ededb1ed: Drops what 1.0 does not need.

  `@autometa/app`, `@autometa/overloaded`, `@autometa/file-proxies` and `@autometa/fixture-proxies` are removed from the repository and are not part of 1.0. Nothing in Autometa imported them, and the suite tree replaces what they did: [Packages that are gone in 1.0](https://bendat.github.io/autometa/docs/migrating/from-autometa-v0#packages-that-are-gone-in-10) says what to use for each. The published versions stay on npm.

  Dependencies a package listed and never imported are gone, so a project installs less:

  - `@autometa/assertions`: `@autometa/cucumber-expressions`, `@autometa/injection`, `@autometa/scopes`, `@cucumber/cucumber-expressions` and `tslib`.
  - `@autometa/cucumber-expressions`: `@autometa/app`, `@autometa/asserters`, `@autometa/datetime`, `@autometa/errors`, `@autometa/overloaded`, `@autometa/types`, `colorette`, `diff` and `luxon`.
  - `@autometa/dto-builder`: `@autometa/injection`, `any-date-parser`, `class-validator` and `closest-match`.
  - `@autometa/cli`: `@autometa/coordinator` and `@babel/code-frame`. `@autometa/scopes` and `@autometa/test-builder` are used only by its tests, so they are development dependencies.
  - `@autometa/http`: `url-join-ts`.
  - `@autometa/runner`: `tslib`, which only its type-check needs, is a development dependency.

  Unused code is gone too: four empty or example-only files of `@autometa/gherkin` that no build or import reached, and helpers nothing called (`toBuilderConfig` and `getDecoratorDefaults` in `@autometa/dto-builder`, `NO_QUARANTINE` in `@autometa/executor`, and `isKnownBuiltInMarker` in `@autometa/http`). None was exported from a package's entry.

- 3bcffc028: A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
- 83e7efb78: A `Rule`'s Background steps are now in the pickles of its scenarios and outline rows, after the Feature's Background, as
  in Cucumber's own pickle compiler. They ran before, but had no step events, attachments made in them went to the scenario
  rather than the step, and the Messages stream could not match the scenario to its Gherkin, so the report showed its steps
  without keywords or lines and left the Rule's Background out.
- 2c356adfd: `generatePickles` now expands a Scenario Outline inside a `Rule` into one pickle per Examples row (it was emitted as a single unexpanded scenario). A row's pickle tags now include the Examples tags, as in Cucumber's own pickle compiler, for outlines at the top level and inside rules.
- 5462ca51f: `DataTable` accessor misuse (an index outside the table, a missing or repeated header, a bad `subTable` range, `rowsHash()` on a table that is not two columns wide) now throws a `StepDataError` with code `AM3303`, instead of a plain `RangeError` or `Error`. The out-of-range message gives the valid rows and columns with an en dash: `AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2).`
- 8e582d99e: A typed table's `column(key)` and `hashesBy(key)` read only a row's own keys. A key the row leaves out (`#notpresent`) that is also a name on `Object.prototype`, such as `constructor`, `toString` or `__proto__`, now reads as `undefined`, as any other absent key does, and not as the object's inherited member. A declared column called `__proto__` keeps its value.
- 202ccae63: Test helpers are no longer published.
- Updated dependencies [8c26bb0f5]
- Updated dependencies [89999cbd2]
- Updated dependencies [5d7ccb7d4]
- Updated dependencies [0c8261b34]
- Updated dependencies [feb820939]
- Updated dependencies [5eb7f5b3e]
- Updated dependencies [606deadc7]
- Updated dependencies [7fceebdc9]
- Updated dependencies [09aae0fa0]
- Updated dependencies [7d190df36]
  - @autometa/errors@1.0.0-rc.3

## 1.0.0-rc.2

### Minor Changes

- 1bd3dbe5: feat: add explicit table keys mapping and class/instance table option providers

## 1.0.0-rc.1

### Patch Changes

- Roll prerelease tag to rc.1+ for the v1 rewrite packages (rc2 drop).

## 1.0.0-rc.0

### Major Changes

- 39896e93: Autometa v1 rewrite: start the `-rc` prerelease line for the new major version series (HTTP is a breaking change from v1 and becomes v2).

  This release candidate includes:

  **Breaking Changes:**

  - Complete v1 rewrite with new architecture and API
  - HTTP package breaking changes (now v2)

  **Fixes:**

  - `dto-builder`: Omit undefined validator in extend config
  - `dto-builder`: Factory extend with defaults and methods support
  - `test-builder`: Avoid non-null assertions in edit distance calculation
  - `assertions`: Move HTTP matcher placeholder out of test files
  - `runner`: Make JSON.stringify(world) safe
  - `http`: Avoid double query serialization in axios transport

  **Improvements:**

  - `testrail-cucumber`: Harden Gherkin parsing and attach rule metadata
  - `cli`: Improve test stability (ANSI color handling, control regex)
  - `bind-decorator`: Add error case test coverage to meet 90% threshold
  - Build stability: Isolated tsbuildinfo for type builds
  - CI workflows: Fixed shell quoting in version detection across all workflows
  - Examples: Align tsconfigs and use this-bound step functions

  **Documentation:**

  - Expanded lifecycle and runtime architecture docs
  - New discovery and from-scratch getting started guides
  - Updated configuration and HTTP client reference

## 0.7.2

### Patch Changes

- @autometa/dto-builder@0.13.11

## 0.7.1

### Patch Changes

- @autometa/dto-builder@0.13.10

## 0.7.0

### Minor Changes

- 7440e9f: feat: new group based hooks for feature, rule, outline and examples

## 0.6.15

### Patch Changes

- 205ee3b: fix: data tables not interpolated in Examples

## 0.6.14

### Patch Changes

- 6e2203c: feat: transformers for table documents, retry scenarios and examples

## 0.6.13

### Patch Changes

- bf6e5dd: fix: examples with multiple headers not interpolating correctly

## 0.6.12

### Patch Changes

- c9cc41c: fix: additional example interpolation fixes

## 0.6.11

### Patch Changes

- be770fc: fix: title interpolation for outlines and their steps

## 0.6.10

### Patch Changes

- 51ad241: fix(gherkin): data tables throwing errors for more than 3 cells

## 0.6.9

### Patch Changes

- Updated dependencies [603d0d0]
  - @autometa/dto-builder@0.13.9

## 0.6.8

### Patch Changes

- @autometa/dto-builder@0.13.8

## 0.6.7

### Patch Changes

- Updated dependencies [536004e]
  - @autometa/dto-builder@0.13.7

## 0.6.6

### Patch Changes

- Updated dependencies [cccedea]
  - @autometa/dto-builder@0.13.6

## 0.6.5

### Patch Changes

- Updated dependencies [db87a56]
  - @autometa/dto-builder@0.13.5

## 0.6.4

### Patch Changes

- Updated dependencies [ae7e34f]
  - @autometa/dto-builder@0.13.4

## 0.6.3

### Patch Changes

- manual release
- Updated dependencies
  - @autometa/dto-builder@0.13.3

## 0.6.2

### Patch Changes

- Updated dependencies
  - @autometa/dto-builder@0.13.2

## 0.6.1

### Patch Changes

- Updated dependencies [95512a3]
  - @autometa/dto-builder@0.13.1

## 0.6.0

### Minor Changes

- 7e9d2bc: feat: Table Documents

  Introduces a new way of handling tables which are horizontal (HTable) or vertical (VTable) which maps
  the headers of a table to an object properties, defined using a class.

  [docs](https://bendat.github.io/autometa/docs/cucumber/test_runner/datatables#table-documents)

### Patch Changes

- Updated dependencies [7e9d2bc]
  - @autometa/dto-builder@0.13.0

## 0.5.8

### Patch Changes

- d563916: feat: replace 'reflect-metadata' with custom solution
- Updated dependencies [d563916]
  - @autometa/dto-builder@0.12.0

## 0.5.7

### Patch Changes

- Updated dependencies [3fe2ad4]
  - @autometa/errors@0.2.2

## 0.5.6

### Patch Changes

- Updated dependencies [3493bb6]
  - @autometa/errors@0.2.1

## 0.5.5

### Patch Changes

- Updated dependencies [4f7d4d0]
  - @autometa/dto-builder@0.11.1

## 0.5.4

### Patch Changes

- 6fe8f64: docs: improved typedocs on public interface

## 0.5.3

### Patch Changes

- Updated dependencies [b5ce008]
- Updated dependencies [8f116d9]
  - @autometa/errors@0.2.0
  - @autometa/dto-builder@0.11.0

## 0.5.2

### Patch Changes

- 04ed85d: feat: added HTP client based on axios
- Updated dependencies [04ed85d]
  - @autometa/bind-decorator@0.5.1
  - @autometa/dto-builder@0.10.1
  - @autometa/overloaded@0.3.2
  - @autometa/errors@0.1.4

## 0.5.1

### Patch Changes

- 4b796f8: Fix: expose asJson on Data Tables

## 0.5.0

### Minor Changes

- 329c6b8: Fix: asJson missing from new tables, 'missing' missing from primitive regex's

## 0.4.5

### Patch Changes

- 53f958e1: Fix: steps not executing onStepEnded event when an error was thrown
- Updated dependencies [53f958e1]
  - @autometa/errors@0.1.3
  - @autometa/types@0.4.1

## 0.4.4

### Patch Changes

- Updated dependencies [12bd4b1e]
  - @autometa/errors@0.1.2

## 0.4.3

### Patch Changes

- 29ed7239: fix(test-builder): onStepStart event not firing

## 0.4.2

### Patch Changes

- Updated dependencies [e243e8b4]
  - @autometa/overloaded@0.3.1

## 0.4.1

### Patch Changes

- e8f02f3a: Small bug fixes, unit test coverage, tag expressions
- Updated dependencies [e8f02f3a]
  - @autometa/errors@0.1.1

## 0.4.0

### Minor Changes

- 554b77e: Releasing packages

### Patch Changes

- Updated dependencies [554b77e]
  - @autometa/bind-decorator@0.5.0
  - @autometa/dto-builder@0.10.0
  - @autometa/overloaded@0.3.0
  - @autometa/errors@0.1.0
  - @autometa/types@0.4.0

## 0.3.3

### Patch Changes

- Updated dependencies [8ad0f1f]
  - @autometa/dto-builder@0.9.4

## 0.3.2

### Patch Changes

- Updated dependencies [b3edef2]
  - @autometa/dto-builder@0.9.3

## 0.3.1

### Patch Changes

- 6a4a9ac: Swapped project type to "composite", unified build system for most projects
- Updated dependencies [6a4a9ac]
  - @autometa/dto-builder@0.9.2

## 0.3.0

### Minor Changes

- b48f577: Added initial implemention of scopes and updated `overloads`

### Patch Changes

- @autometa/dto-builder@0.9.1

## 0.2.5

### Patch Changes

- Updated dependencies [a874510]
  - @autometa/dto-builder@0.9.0

## 0.2.4

### Patch Changes

- bc5e12c: Added 'overloaded' package for overloaded or pattern matched functins and methods

## 0.2.3

### Patch Changes

- 64bacd4: added 'tryGet' to datatables

## 0.2.2

### Patch Changes

- Updated dependencies [064b589]
  - @autometa/dto-builder@0.8.0

## 0.2.1

### Patch Changes

- cfc35f4: Update build systems on packages to use tsup
- Updated dependencies [cfc35f4]
  - @autometa/dto-builder@0.7.1
  - @autometa/types@0.2.1
