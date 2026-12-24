---
"@autometa/cli": minor
---

`autometa perf` keeps a few iterations of each scenario in full: the three slowest, the first three failures of each error group and a typical one, as the load-summary record's `exemplars`, masked like every output. A load's iterations now keep their console output to themselves: it is dropped, except an exemplar's. The untimed smoke pass prints it as before. The end-of-load summary names an example under each scenario that failed, or whose bound did.
