---
"@autometa/project": major
"@autometa/config": major
"@autometa/cli": major
"@autometa/playwright-loader": major
---

feat(errors)!: one printer, and the errors the CLI stops on are `DiagnosticError`s (D-115)

Breaking, per package:

- `@autometa/project`: `ProjectError`, `TagExpressionError`, `IntrospectionGuardError` and the loader's detector errors extend `DiagnosticError`. A message that had no code gains it (`IntrospectionGuardError`: `AM1108: ...`, the detectors' errors: `AM1101: ...`), and `TagExpressionError`'s is `AM1206: ...` where it was `AM1206 error: ...`. `ProjectError.isProjectError` answers by shape (a coded error with `diagnostics`), so it also holds for an error from another copy of the package and for the CLI's `PreflightError`. `ProjectDiagnostic` extends the shared `Diagnostic`, and `formatDiagnostic` and `DiagnosticSeverity` are re-exported from `@autometa/errors`.
- `@autometa/config`: an environment the config does not define (AM1005) is a `DiagnosticError` with exit code 2: its message is `AM1005: Unknown environment ...` where it was `AM1005 Unknown environment ...`, and the CLI prints `AM1005 error: ...`. `unknownEnvironmentError` returns a `DiagnosticError`.
- `@autometa/cli`: every command prints an error that stops it through one function, so the same error reads the same under `run`, `steps`, `list`, `verify`, `coverage openapi` and `generate openapi`: the line a listed finding has (`AM1206 error: text`), the cause's stack for a load error (exit code 3), and a new line, `See <the code's section in the error-code reference>`. `ChangedError` (AM1017), `FormatOptionError` (AM1012), `StepLoadError` (AM1109), `PreflightError`, and the errors for AM1016, AM1019 and AM4412 are `DiagnosticError`s whose message is `AM1017: text` where it was `AM1017 error: text` (AM4412's had no `error`, and the CLI now prints `AM4412 error: ...`). A stopped command's `--json` document carries the error's `detail` and `diagnostics`, as before.
- `@autometa/playwright-loader`: AM1020 (a selection file that cannot be used) is a `DiagnosticError` with exit code 2, and its message is `AM1020: ...` where it was `AM1020 error: ...`. The package depends on `@autometa/errors`.

See [What an error carries](https://bendat.github.io/autometa/docs/reference/error-codes#what-an-error-carries) and [Errors with a code](https://bendat.github.io/autometa/docs/getting-started/migration-v1#errors-with-a-code).
