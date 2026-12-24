---
"@autometa/messages": minor
"@autometa/report": patch
"@autometa/cli": patch
---

Performance mode: the load summary of a load with workers says how far its main process fell behind apart
from the workers, in an optional `generator.mainProcess`. A main process that lagged is said to have, in
the terminal and in the report's Run details, and no longer read as a generator whose latencies include
its own queueing.
