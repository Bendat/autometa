---
"@autometa/test-builder": major
---

refactor(errors)!: `RecordedBindingError` extends `DiagnosticError` (D-115)

Breaking:

- `RecordedBindingError` extends `DiagnosticError`. Its message is `AM1010: ...` or `AM1018: ...` where it was `AM1010 error: ...` or `AM1018 error: ...`: one form for every diagnostic. `detail` is the text after the code.
- `exitCode` is `3` for AM1010 (a load error, as before) and absent for AM1018. A failure of a step has no exit code (it was `1`).
- The package depends on `@autometa/errors`.
