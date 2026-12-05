---
"@autometa/cli": minor
---

Add `autometa run --format messages[:path]` (short `-f`): the standalone runtime writes the run as Cucumber Messages (NDJSON), by default to `reports/run.ndjson`, with environment variables that look like secrets masked. An unsupported or empty `--format` stops the run with `AM1012` and exit code 2; under a native runner, in a dry run, or when the file cannot be written, `AM3104` warns and the run goes on.
