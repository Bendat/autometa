---
"@autometa/suite-tree": patch
---

Part of performance mode (`autometa perf`, landing in stages): a tear-down a load watches is followed as it runs, so a
load whose tear-down is still running when its grace runs out can say which fixture or hook it was inside. Internal.
