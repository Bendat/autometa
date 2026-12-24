---
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/cli": minor
"@autometa/report": minor
---

A load's workers are configured with `perf.workers` in the environment (D-214); `--workers` overrides it. The header
says how to pick the same sequence again: `Workers: 4 · repeat with --seed 4711 --workers 4`. A worker that ends
before its share is done now stops the load instead of failing the command: the figures so far are printed and
judged, the summary names the worker and its error, the load-summary record's `stoppedBy` is `{ worker, error }`, and
the command exits with `1`, or `8` when a threshold failed as well. The record says how many `workers` carried the
load and marks each threshold declared with `stopOnFail`; the report's Load tab marks every such bound and names a
worker that stopped the load.
