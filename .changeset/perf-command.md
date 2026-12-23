---
"@autometa/cli": minor
---

`autometa perf -e <environment>` runs the scenarios tagged `@perf` as a load, in this process, against the
origins the environment lists in `perf.targets`. It prints the environment, model, limits and mix first, runs
each scenario once untimed as a smoke gate, then the load, and prints each scenario's, step's and HTTP call's
latency and failures. `--vus`, `--rate`, `--duration` and `--iterations` override the model within its limits
(AM3602); `--seed` picks the mix; `--dry-run` sends nothing. An environment with no `perf` is AM3603 and a suite
with nothing tagged is AM3605, both exit 2. Ctrl-C stops the load with 130 and prints the figures so far.
