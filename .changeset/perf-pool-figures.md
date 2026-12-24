---
"@autometa/cli": patch
---

Performance mode: a load with workers no longer rebuilds its figures for every worker message; a step
keeps its HTTP calls when a worker sends its figures while the step runs; steps are listed scenario by
scenario, with same-named scenarios of two features apart; a lost worker's arrivals and drops are still
counted; the main process measures its own event loop's delay too; and it works the figures out once a
second for the live line and the threshold checks alike.
