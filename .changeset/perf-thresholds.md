---
"@autometa/config": minor
"@autometa/cli": patch
---

A load's thresholds are judged: `autometa perf` prints each bound on the run, a scenario, a step (pooled by its
definition's expression) or an HTTP operation with what was measured, and exits with 8 when one fails. With
none declared, the run's error rate must stay below 1%. A threshold on a scenario or step the load does not have
is refused before it starts (AM3606). The config refuses a figure in the wrong unit for its metric, and exports
`readPerfBound` and `keepsWithin`, so a bound is read one way.
