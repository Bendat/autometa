---
"@autometa/openapi": minor
---

refactor(errors): `SpecError` extends `DiagnosticError` (D-115), and `isSpecError` answers by shape

- `SpecError` extends `DiagnosticError`: its code and `detail` are the first finding's, its `diagnostics` are the findings, and its `exitCode` is 2 (as before). Its message is unchanged.
- `isSpecError` answers by shape: a coded error named `SpecError` with a list of findings. It holds for an error from another copy of this package, and it no longer holds for a plain error with a `SpecError` name and no code.
- The package depends on `@autometa/errors`.
