---
"@autometa/cli": minor
"@autometa/messages": minor
"@autometa/report": minor
---

A tear-down that fails after a load no longer loses its figures. `autometa perf` prints and records them, says which
fixture or hook failed and in how many virtual users or workers, and exits 1, or 8 when a threshold failed as well. The
load-summary record has a new optional field, `teardownFailures`, and the report shows it in red. Before, one process
threw without a summary, and over workers the load was reported as a lost worker with 0 iterations. Every tear-down now
runs, however many fail. Load workers speak protocol 6: they send their figures before they tear down.
