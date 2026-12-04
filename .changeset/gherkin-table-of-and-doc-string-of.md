---
"@autometa/gherkin": minor
---

Add `tableOf`, `docStringOf`, `defineTableType` and `defineDocStringType`, the declarations a step uses to type its table and doc string.

- `tableOf({ drink: "string", shots: "int" })` types `hashes()`, `column(name)` and `hashesBy(name)`. A header matches a key as written or in camelCase, a column can name its `header`, be `optional`, or take a parameter-type name, a parameter type as a value, or any Standard Schema. `tableOf()` declares a table of strings, `.optional()` lets a step run without one, and `tableOf.schema(S)` validates each row with one schema. A column the spec does not name is an error with a did-you-mean unless the spec says `{ extraColumns: "ignore" }`.
- An empty cell stays `""` in an untyped table and a `string` column, is `undefined` in an optional column, and is an error naming the cell in any other required typed column. A cell is matched as a whole.
- `defineTableType` registers an entry, row or whole-table converter (Cucumber-JVM's `@DataTableType`), passed as the step's table declaration; the converted result is `table.value`.
- `docStringOf()`, `docStringOf({ contentType })`, `docStringOf.json()` and `docStringOf.json(S)` give a typed `docString.content`, `docString.contentType` and `docString.value`; `defineDocStringType` registers a transformer or a JSON schema.
- `resolveTable` and `resolveDocString` read a table or doc string through its declaration. Failures are `StepDataError`s with stable codes (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that name the cell, row and column.
- Adds `StandardSchemaV1` and its helpers; Autometa depends on no schema library.
