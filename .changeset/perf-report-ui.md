---
"@autometa/report": minor
---

Part of performance mode (`autometa perf`, landing in stages): the report draws a run's load summary in a Load tab,
with its verdict and gate, each failed threshold's evidence, the load over time, its periods, its scenarios and steps,
and the iterations it kept in full. The Overview has a line for it, and a run with a load and no scenarios opens on
it. Two streams that each hold a load are refused when combined into one report.
