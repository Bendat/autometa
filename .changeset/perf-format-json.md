---
"@autometa/cli": patch
---

`autometa perf --format json:<path>` writes the load-summary record, alone and redacted, to the path relative to
the project once the load has run: the model as run, a latency histogram per scenario, step and HTTP operation,
the error groups, each threshold's outcome and the bound that stopped the load. Any other format is refused before
the load starts.
