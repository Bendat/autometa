---
"@autometa/config": minor
"@autometa/messages": minor
"@autometa/report": patch
---

Performance mode: `perf.grace` (a duration, default `"30s"`) says how long a load waits for the iterations still
running when it is stopped, fails or reaches its end, and for its tear-down. The load-summary record keeps it as
`graceMs`, and lists the workers the grace ended in `endedWorkers`, each with whether it was ended `during` the load,
its last figures missing, or its tear-down. A worker the grace ended fails the load: `autometa perf` exits with 1, or 8
when a threshold failed, and the report's verdict says Failed and names it.
