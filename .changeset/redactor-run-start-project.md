---
"@autometa/project": patch
---

`featureEntry` and `featureEntrySync` register the secret-looking `process.env` variables with the redactor before they build an entry, so every host (Vitest, Jest, Playwright and the standalone runtime) masks them in each worker's errors and output, whatever `--format` is.
