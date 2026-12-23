---
"@autometa/config": minor
---

An environment can declare a load under `perf`: the origins it may send to (`targets`, required), its model (a closed
load of virtual users, or an open load of arrivals a second), a warm-up, ceilings (`limits`) and thresholds grouped by
the run, a scenario, a step definition or an HTTP operation. Only an environment has one: `defineConfig` refuses `perf`
in `default`, which every environment inherits. Nothing runs a load yet.
