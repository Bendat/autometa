---
"@autometa/suite-tree": patch
---

A tear-down that `autometa perf` watches is followed as it runs, so a load whose tear-down is still running when its
grace runs out can name the fixture or hook it was in.
