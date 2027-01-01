---
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/report": patch
---

Performance mode: `perf.grace` (a duration, default `"30s"`) says how long a load waits for the iterations still
running when it is stopped, fails or reaches its end, and for its tear-down. The load-summary record keeps it as
`graceMs`, and lists the workers the grace ended in `endedWorkers`; the report's verdict names them, and says "at
least" of the iterations abandoned when a worker was ended.
