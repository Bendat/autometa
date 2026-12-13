---
"@autometa/gherkin": major
---

refactor(errors)!: the step-data errors extend `DiagnosticError` (D-115), and `StepDataDefinitionError` is no longer a `TypeError`

Breaking:

- `StepDataDefinitionError` (AM2313, a table or doc-string definition that is not valid) extends `DiagnosticError` and is not a `TypeError` (this amends the earlier decision that kept it one). Its message is unchanged. Catch it with `isDiagnosticError` (from `@autometa/errors`), or with `instanceof StepDataDefinitionError` in this package.
- `StepDataError` (AM2301 to AM3303) extends `DiagnosticError`. Its message is unchanged (`AM2305: ...`); `detail` is the text after the code.
- The package depends on `@autometa/errors`.
