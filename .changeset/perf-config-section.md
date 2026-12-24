---
"@autometa/config": minor
---

Part of performance mode (`autometa perf`, landing in stages): `defineConfig` and profiles accept a `perf` section,
used by `autometa perf`: the load model (closed, open or staged), groups and their mix, warm-up, transport, assertion
records, workers, limits, periods and thresholds, with the duration and bound grammar and its errors. Nothing reads
the section until the command ships.
