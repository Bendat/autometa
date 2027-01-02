---
"@autometa/messages": minor
"@autometa/cli": patch
"@autometa/report": patch
---

Performance mode: the load-summary record counts the iterations a load abandoned when its grace ran out
(`abandoned`, 0 normally, and at least that many when a worker was ended). `autometa perf` says how many after its
summary, and the report's Load tab says so in the load's verdict.
