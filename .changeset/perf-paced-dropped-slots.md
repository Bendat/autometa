---
"@autometa/cli": patch
"@autometa/messages": patch
---

A closed load with `pacing` and a `duration` counts the slots its users never ran, being still behind when the
duration ended, as dropped. The shortfall shows in the summary and the load-summary record (`arrivals`), and a
`dropped` threshold judges it. Before, they vanished without a count.
