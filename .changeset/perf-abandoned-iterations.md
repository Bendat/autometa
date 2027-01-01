---
"@autometa/messages": minor
"@autometa/cli": patch
"@autometa/report": patch
---

Part of performance mode (`autometa perf`, landing in stages): the load-summary record counts the iterations a stopped
or failed load abandoned when its grace ran out (`abandoned`, 0 normally), and the report's view model says them in
the load's verdict whenever there are any.
