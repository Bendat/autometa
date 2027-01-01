---
"@autometa/cli": patch
---

Part of performance mode (`autometa perf`, landing in stages): a load run across worker processes, their figures
merged into one load's, its requests held to the targets its environment lists, and a stopped load's workers bounded
by its grace, a worker still waiting after it ended and its tear-down skipped. Internal, and reachable from no command
yet. The cli now depends on `undici`.
