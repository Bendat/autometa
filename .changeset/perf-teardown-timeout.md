---
"@autometa/messages": minor
"@autometa/cli": patch
---

Part of performance mode (`autometa perf`, landing in stages): a load's schedule end and its tear-down are bounded by
its grace, as a stop is. A load-summary record's teardown failures gain a `timeout` kind, a tear-down still running
when the grace ran out, with the fixture or hook it was inside when that is known.
