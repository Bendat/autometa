---
"@autometa/gherkin": minor
---

`STEP_DATA_ERROR_CODES` has `tableNotDeclared` (`AM2302`: the feature gives a table to a step that declares none) and `docStringNotDeclared` (`AM2309`, which a missing declared doc string already used: the feature gives a doc string to a step that declares none). `TableType` and `DocStringType` (what `defineTableType` and `defineDocStringType` return) gain an `Opt` type parameter, and their `optional()` returns the same named type, so a registered type that is optional is still checked against the node that must register it.
