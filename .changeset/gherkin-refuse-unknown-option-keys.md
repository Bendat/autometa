---
"@autometa/gherkin": major
"@autometa/core": major
---

`defineTableType`, `defineDocStringType`, `tableOf(columns, options)` and `tableOf.schema(schema, options)` refuse a key they do not take, with the nearest known key. Before, it was ignored. **Breaking:** a definition with such a key throws a `TypeError` when the file loads, naming the call, each unknown key with its nearest known key, and the keys it takes. For example, `tableOf({ drink: "string" }, { extraColumn: "ignore" })` now fails with `tableOf(columns, options): unknown option 'extraColumn' (did you mean 'extraColumns'?). The only option is 'extraColumns'.`
