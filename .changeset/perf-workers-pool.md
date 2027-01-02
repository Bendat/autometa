---
"@autometa/cli": patch
---

Part of performance mode (`autometa perf`, landing in stages): a load run across worker processes, their figures
merged into one load's, its requests held to the targets its environment lists, and its workers bounded by its grace:
a worker still waiting on its iterations or its tear-down after it is ended, and listed. Internal, and reachable from
no command yet. The cli now depends on `undici`.
