---
"@autometa/gherkin": major
"@autometa/autometa": major
---

`defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `StepDataDefinitionError` (a `TypeError`) with the code `AM2313` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `AM2313: tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.` The definition errors these calls already threw (a missing name, a schema that is not a Standard Schema, and the like) are now `StepDataDefinitionError`s with the same code: they are still `TypeError`s, and their messages now start with `AM2313: `.
