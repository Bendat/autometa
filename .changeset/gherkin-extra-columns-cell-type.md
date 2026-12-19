---
"@autometa/gherkin": minor
"@autometa/suite-tree": minor
"@autometa/runner": minor
---

`tableOf`'s `extraColumns` option takes a cell type as well as `"error"` and `"ignore"`: every column the spec does not name is read with it. A table whose columns are not known in advance, such as a `| field | value |` table of any fields, reads as typed values with the markers applied: `tableOf({}, { extraColumns: "json" })` gives rows of `Record<string, unknown>` (`#null` is `null`, and `#notpresent` leaves the key out), and with `{ transpose: true }` a vertical table is one record. The type is a built-in name, a runner's parameter-type name, a parameter type or a Standard Schema, as for a named column; a named column keeps its own type, and the row is `RowOf<S> & Record<string, T>`. An unnamed column's key is its header as written. A misspelt type name is a compile error. The plan's header check (`autometa verify`) reports no `AM2304` for an unnamed column of such a step, and still reports a missing declared column (`AM2303`) and a repeated key (`AM2312`). `@autometa/suite-tree` and `@autometa/runner` pass the new option through their `tableOf`. `TableSpecInternals.extraColumns` is now `"error" | "ignore" | { type }`, and `defineTableType` still takes only the two modes.
