---
"@autometa/project": minor
"@autometa/cli": minor
---

fix(project,cli): a diagnostic thrown while a project file loads is reported under its own code (D-137)

A step, support or event file that throws a diagnostic while it loads (`AM2502`, a `defineHttpSteps` mapping with a mistyped key's `AM4501`, `AM2313`, a second root's `AM2533`) was reported by `autometa verify`, `steps`, the preflight of `autometa run` and the standalone runtime as `AM1109` ("a project file threw"), with the real code only inside the stack. It is now reported as that diagnostic: its own code, its text as the message, the file and the line, with no stack. The exit code is still `3`, because the finding is marked `loading`, and it is a load error whatever its code.

- `@autometa/project`: `ProjectDiagnostic.code` widens from `ProjectDiagnosticCode` to `ProjectDiagnosticCode | AutometaCode` (any `` `AM${number}` ``, a new exported type), and `ProjectDiagnostic` gains `loading?: boolean`. `exitCodeOfDiagnostics` answers `3` for a finding with `loading: true`. `AM1109` narrows to a file that threw something that is not a diagnostic (a diagnostic one level down an error's `cause`, or the reason of an unhandled rejection, counts as a diagnostic). The `AM2533` special case folds into the rule: it is no longer one of the introspection codes (`INTROSPECTION_CODES` and `INTROSPECTION_RULES` lose it). New exports: `thrownDiagnosticOf` and `loadingDiagnostic`.
- `@autometa/cli`: the headline code of these findings changes in `verify`, `steps` and the preflight's text, and a `loading` finding carries `"details": { "loading": true }` in a command document. A script that counts `AM1109` sees fewer. The standalone runtime throws a `ProjectError` with that one finding (exit code `3`) where it threw `StepLoadError`; `StepLoadError` (`AM1109`) remains for other causes. The preflight softens a `loading` finding for a file no selected feature can see to a warning, as it does `AM1109`.

See [a diagnostic thrown while a file loads](https://bendat.github.io/autometa/docs/reference/error-codes#a-diagnostic-thrown-while-a-file-loads).
