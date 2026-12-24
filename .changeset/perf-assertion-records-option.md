---
"@autometa/config": minor
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
---

Performance mode: `perf.assertionRecords: "all"`, or `--record-assertions` for one run, records the assertions of every
iteration, so a load's examples list what each step asserted. The load's header names it before the first request, the
load summary says `assertionRecords: "all"`, and the terminal and the report's Run details say that latencies include
the cost.
