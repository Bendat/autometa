---
"@autometa/cli": patch
"@autometa/messages": patch
"@autometa/report": patch
---

`perf.limits.duration` now holds for a closed model that only counts iterations: no iteration starts after it, what
ran is kept, the record's `stoppedBy` says `{ limit: "duration", durationMs }`, the report says the limit stopped
the load, and the command exits with 1, or 8 when a threshold failed. A warm-up longer than the limit is refused
before the load (AM3602).
