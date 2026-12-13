---
"@autometa/events": minor
"@autometa/suite-tree": minor
"@autometa/executor": minor
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/env": patch
---

`log` is console-shaped and has levels, and the standalone runtime captures the console. `log(...values)` writes an `info` entry and formats its values as the console does (`util.format`, no colour, objects to depth 4, then masked); `log.debug`, `log.info`, `log.warn` and `log.error` take the same arguments at their own level. `Logger` in `@autometa/suite-tree` changes from `(message: string) => void` to that shape: a call with one string behaves as before. A log entry is still an `attachment` event of Cucumber's own type, `text/x.cucumber.log+plain`, with the level and the source written as media-type parameters only when they are not `info` and `log` (`;level=warn`, `;source=console`). `@autometa/events` exports `LOG_MEDIA_TYPE`, `logMediaType` and `readLogEntry`, and nothing else builds or parses the string; `@autometa/messages` re-exports them and reads them in its scenario views. Cucumber's html and pretty formatters were measured against the three forms: neither drops a parametrised entry (the html report shows it as a collapsed text attachment, the pretty formatter as a plain line).

**Behaviour change in the standalone runtime:** while a step or a hook of a scenario runs, `console.log`, `info`, `debug`, `warn` and `error` are no longer written at the moment they are called. Each becomes a log entry of that step (source `console`, redacted) and the terminal prints it under the step when the scenario ends. Outside a step or hook the console is untouched, and so are `console.dir`, `table`, `group`, `trace` and writes to `process.stdout`. `test.console: "inherit"` in the config, or `AUTOMETA_CONSOLE=inherit` for one run, restores the old behaviour, which is what to use when a step hangs and its output is wanted now. Vitest, Jest and Playwright capture the console themselves, and Autometa patches nothing there (`ExecutorRuntime.ownsConsole` is true for the standalone runtime only). `@autometa/executor` also makes a step or hook wait for the entries it started before its `completed` event, so a listener hears them first, and `logging.groupSteps` is ignored while the console is captured. `@autometa/env` publishes `redact` as shared state so the executor can mask what it captures without importing the package.

The standalone summary counts a scenario that ended pending (a `Pending(...)` or `ToDo(...)` step, `skip(reason)`, a `requires` the profile does not meet) under `Pending`, as its block already said, and no longer under `Skipped`. Exit codes are as they were. A script that read `Skipped: n` for those scenarios reads `Pending: n`.
