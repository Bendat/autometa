---
"@autometa/cli": minor
---

Performance mode: `autometa perf -e <environment>` runs the scenarios tagged `@perf` as a load, against the origins
the environment's `perf.targets` lists, and judges it by its thresholds.

- It prints the environment, model, limits and mix first, runs each scenario once untimed as a gate, warms up for
  `perf.warmUp`, then runs the load: a closed model of virtual users, paced or not, or an open model of arrivals a
  second in stages. `perf.groups` runs several models side by side, each over the scenarios its tag expression
  selects, and `@perf:weight=N` sets a scenario's share of its mix.
- A request to an origin `perf.targets` does not list, redirects included, is refused before it is sent and stops the
  load (AM3601), from before the support and step files are imported.
- Only the features and rules of the load's scenarios are set up and torn down: an untagged feature's `BeforeFeature`
  and `BeforeRule` hooks do not run.
- The target guard and the default transport are in place before the support and step files load, in the command and
  in each worker: a client created as a module loads takes the load's transport.
- Every line the command writes to the terminal is masked as its records are, the error it stops on and its warnings
  included, and a request through `fetch` that the grace abandoned is cancelled once the load is over.
- It prints each scenario's, step's and HTTP operation's latency and errors, and judges `perf.thresholds` on the run,
  a scenario, a step or an operation, and on `perf.periods`, windows of the load compared with a baseline. A failed
  threshold exits 8; `stopOnFail` stops a load that keeps failing. With none declared, the run's error rate must stay
  below 1%.
- `--workers <n>` (or `perf.workers`) spreads the load over worker processes and adds up what each measured. A
  `run` fixture and `BeforeRun` and `AfterRun` run once for the whole load.
- A live line shows the load on a terminal as it runs. `--format json:<path>` writes the load-summary record, and
  `messages[:path]` the Messages stream with the record in it, which the report draws in its Load tab, with a few
  iterations of each scenario kept in full as examples.
- `--vus`, `--rate`, `--duration` and `--iterations` override the model within `perf.limits` (AM3602); `--seed`
  picks the mix; `--dry-run` sends nothing. Ctrl-C stops the load with 130 and prints the figures so far.
- A load that is stopped, fails or reaches its end waits `perf.grace` (30 s) for what is still running, then
  abandons it and says so, and ends a worker still waiting, which fails the load (exit 1, or 8 when a threshold
  failed). A load that fails prints the error that failed it, with its own exit code, and then what its grace
  abandoned. An interrupt during the set-up or the smoke pass gives what is running there the same grace, then
  abandons it and exits 130.
