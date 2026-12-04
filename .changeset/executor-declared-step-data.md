---
"@autometa/executor": minor
---

A step whose options declare `table` and/or `docString` now receives them typed, on the world as `world.table` and `world.docString`. The executor reads the feature step's table through its `tableOf(...)`, `tableOf.schema(...)` or `defineTableType(...)` declaration (transposed first when the step sets `transpose: true`), reads the doc string through `docStringOf(...)`, `docStringOf.json(...)` or `defineDocStringType(...)`, and fails the step before its handler runs when either does not fit, with a `StepDataError` (`AM2301`-`AM2312`, `AM3301`, `AM3302`) that names the cell. Cells are parsed by the runner's parameter types, matched as a whole; `string`, `word` and the anonymous type take the text as it is. The table and doc string are removed from the world when the step ends, and a world property of the same name is restored.

A step that declares nothing is unchanged: `world.runtime.requireDataTable()`, `requireTable` and the doc-string helpers work as before. Exports `createCellTypeResolver`, `resolveDeclaredStepData`, `attachDeclaredStepData` and `detachDeclaredStepData`.
