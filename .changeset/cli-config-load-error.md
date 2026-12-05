---
"@autometa/cli": minor
"@autometa/project": minor
---

A config file that throws while it is loading is now reported as `AM1002`, names the config file, prints the cause's stack, and exits 3 (was an unlabelled stack trace and exit 1). A config that loads but fails schema validation is unchanged: the validation error, exit 1. `@autometa/project` exports `AM1002`, `configLoadFailure` and `isConfigValidationError`. The signal-to-exit-code mapping for native runners (128 plus the signal number) is now the tested function `runnerExitCode`. The error-code registry gains the `AM1002` section and a planned `AM3303` section.
