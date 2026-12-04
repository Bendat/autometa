---
"@autometa/scopes": minor
---

`StepOptions` and `NormalizedStepOptions` gain `table`, `transpose` and `docString`, the declarations of a step's table and doc string (`tableOf(...)`, `defineTableType(...)`, `docStringOf(...)` from `@autometa/gherkin`). They are kept through `tags()` and the execution-mode variants. A step that sets none of them behaves as before.
