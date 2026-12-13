---
"@autometa/executor": major
"@autometa/events": major
"@autometa/messages": major
"@autometa/dto-builder": major
"@autometa/cli": major
"@autometa/config": major
"@autometa/project": major
---

refactor(errors)!: the descriptive `AUTOMETA_*` codes become `AM` codes (D-115)

There is one family of codes now. Each descriptive code took the number the error-code reference had planned for it, and the warnings keep their text:

| Old code | New code | Package |
| --- | --- | --- |
| `AUTOMETA_INVALID_DURATION` | `AM1007` | executor |
| `AUTOMETA_DEPRECATED_TAG_FAILING`, `AUTOMETA_DEPRECATED_TAG_FAILS` | `AM2402` (one code for both tags) | executor |
| `AUTOMETA_LISTENER_FAILED` | `AM3101` | events |
| `AUTOMETA_SKIPPED_EVENTS_FAILED` | `AM3102` | executor |
| `AUTOMETA_COLLECTION_REPORT_FAILED` | `AM3103` | cli |
| `AUTOMETA_MESSAGES_FEATURE_UNREADABLE` | `AM3105` | messages |
| `AUTOMETA_MESSAGES_FINISH_FAILED` | `AM3106` | messages |
| `AUTOMETA_DTO_UNSUPPORTED_DECORATOR_TARGET` | `AM3201` | dto-builder |
| `AUTOMETA_DTO_DECORATOR_METADATA_MISSING` | `AM3202` | dto-builder |

Breaking:

- A suite that matches an old code (`error.code`, the `code` of a Node warning, the text of a warning) matches the new one. The exported constants (`LISTENER_FAILED_WARNING_CODE`, `SKIPPED_EVENTS_FAILED_CODE`, `COLLECTION_REPORT_FAILED_CODE`, `FEATURE_UNREADABLE_WARNING_CODE`, `FINISH_FAILED_WARNING_CODE`) hold the new codes. The old sections stay in the error-code reference as retired, each pointing at its new code.
- `InvalidDurationError` (executor) and `DtoDecoratorError` (dto-builder) extend `DiagnosticError`, so they are no longer `TypeError`s, and their messages start with the code: `AM1007: Timeout "30sec" ... is not a duration`, `AM3201: DTO default decorators ...`. Catch them with `isDiagnosticError` and `error.code`, or `instanceof` the class. `@autometa/dto-builder` depends on `@autometa/errors` now.
- `AM4416` and `AM4417` (config, project) are `DiagnosticError`s with exit code 2: the message is `AM4416: openapi.specs.a has no "source". ...` where it was `AM4416 openapi.specs.a has no "source". ...`, and the CLI prints `AM4416 error: ...` and the `See` line.
