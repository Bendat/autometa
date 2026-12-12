# Gherkin

## 1.0.0-rc.3

### Major Changes

- 4705c95d1: `defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
- 606deadc7: **Breaking:** Node.js 22.19 or later is now required (`engines.node` is `>=22.19.0`). Node 20 reached end of life in April 2026, and Node 22 releases before 22.19 are no longer supported.

### Minor Changes

- 5b1e84a01: Add `DataTable`, a grid of strings with cucumber-js's `raw()`, `rows()`, `hashes()`, `rowsHash()` and `transpose()` (same behaviour) and Cucumber-JVM's `row(i)`, `column(i | header)`, `cell(row, column)`, `subTable(fromRow, fromColumn, toRow?, toColumn?)`, `height`, `width` and `isEmpty`. Numbers are grid positions: the header row is row 0, as in `raw()`. Add `hashesBy(keyColumn?)`, which keys each body row by one column (it replaces the matrix table and `getCell`), and `asInstances(Class, { headerMap, strict })`. `createDataTable(raw, { transpose: true })` reads a vertical key/value table. Out-of-range access, unknown headers and duplicate keys throw errors that name the call and the table's size. Cells are never coerced.

  `MatrixTable`, the `"matrix"` shape of `createTable`, and `getCell` / `getCellOrThrow` on the horizontal, vertical and matrix tables are now marked `@deprecated` with a pointer to `hashesBy()`. Nothing was removed.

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

### Patch Changes

- 8c26bb0f5: Ship CommonJS declarations. Every package now publishes `.d.cts` files next to its CommonJS build and each `exports` condition has its own `types` (`import` to `.d.ts`, `require` to `.d.cts`, subpaths included), so `require()` of a package from a CommonJS file is typed as CommonJS under `moduleResolution: "node16"` and `"nodenext"` instead of failing with TS1479. Relative imports inside the `.d.ts` files now carry explicit `.js` extensions; without them an ES module consumer under `node16` saw those exports as `any`. `@autometa/core` and `@autometa/playwright-loader` gain `typesVersions` entries so their subpaths also resolve under `moduleResolution: "node"`.
- 3bcffc028: A feature written in another Gherkin dialect (`# language: pt`, `de`, `fr` and the rest) now runs. Steps whose keyword is not English, such as `Dado`, `Quando` and `Então`, failed before any step ran with `Unsupported Gherkin step keyword`. A parsed step now carries a `keywordType` (`context`, `action`, `outcome`, `conjunction` or `unknown`) taken from the Gherkin parser, and the test plan reads it to pick a `Given`, `When` or `Then` definition. A conjunction or `*` in any language takes any definition, as `And`, `But` and `*` do.
- 2c356adfd: `generatePickles` now expands a Scenario Outline inside a `Rule` into one pickle per Examples row (it was emitted as a single unexpanded scenario). A row's pickle tags now include the Examples tags, as in Cucumber's own pickle compiler, for outlines at the top level and inside rules.
- 5462ca51f: `DataTable` accessor misuse (an index outside the table, a missing or repeated header, a bad `subTable` range, `rowsHash()` on a table that is not two columns wide) now throws a `StepDataError` with code `AM3303`, instead of a plain `RangeError` or `Error`. The out-of-range message gives the valid rows and columns with an en dash: `AM3303: cell(5, 0) is outside the table: it has 4 rows (0–3; row 0 is the header) and 3 columns (0–2).`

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
