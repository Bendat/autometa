---
"@autometa/errors": minor
---

feat(errors): `DiagnosticError`, the one class for an error that has a code (D-115)

- `DiagnosticError extends AutomationError`: `code` (`AM` and four digits), `detail` (the text without the code), `message` (`AM2507: <detail>`, one form), `exitCode` (only on an error that stops a command), `docs` (the code's section in the error-code reference, a getter that is not in the serialised error), `diagnostics` (for an error that stands for several findings) and `cause`. `new DiagnosticError(code, detail, { cause, exitCode, diagnostics, message })`.
- `isDiagnosticError(value)` answers by shape (an `Error` whose `code` is `AM` and four digits), so it holds between an ES module's copy of the package and a CommonJS one, where `instanceof` does not.
- `Diagnostic { code, severity, message }`, `DiagnosticSeverity` and `formatDiagnostic` (`AM1004 error: text`) move here from `@autometa/project`, which re-exports them. `formatDiagnosticError(error)` gives the lines a command prints for an error that stops it, and `ERROR_CODES_URL` is where the reference lives.

See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries).
