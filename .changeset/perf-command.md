---
"@autometa/cli": minor
---

Performance mode: `autometa perf -e <environment>` runs the scenarios tagged `@perf` as a load against the origins
the environment's `perf.targets` lists, measures it and judges it by its thresholds.

**Run a load**

- It prints the environment, model, limits and mix first, runs each scenario once untimed as a smoke gate, warms up
  for `perf.warmUp`, then runs the measured load from the start of its model. A scenario that fails the smoke gate
  stops the command before anything is measured.
- `--vus`, `--rate`, `--duration` and `--iterations` override the model within `perf.limits` (AM3602). `--seed` picks
  the mix (default 1, so two loads run the same sequence), and the header says how to repeat it:
  `Workers: 4 · repeat with --seed 4711 --workers 4`. `--dry-run` prints the plan and sends nothing.
- An environment with no `perf` is AM3603, and a suite with nothing tagged is AM3605.
- A quarantined `@perf` scenario is not skipped: it runs and counts in the figures, and the header says
  `quarantine is ignored under load: <scenario>` for each.

**Shape the load**

- A closed model of virtual users, paced or not, or an open model of arrivals a second in stages. `perf.groups` runs
  several models side by side, each over the scenarios its tag expression selects, with its own `startAt` and
  `warmUp`. `@perf:weight=N` sets a scenario's share of its mix, and an outline's rows share its weight.
- `--workers <n>` (or `perf.workers`) spreads the load over worker processes and adds up what each measured. More
  workers than virtual users is refused (AM3607). The smoke gate runs once, in the command's process, and the load
  starts once every worker has run its set-up.

**Keep it to its targets**

- A request to an origin `perf.targets` does not list is refused before it is sent and stops the load (AM3601),
  whether it comes from an Autometa HTTP client, `fetch` or undici's `request()`. The check is on before the support
  and step files are imported, in the command and in each worker.
- Every redirect hop is checked too, including those undici's redirect interceptor follows, and a global dispatcher
  the suite sets during the load is put behind the same check. A request with no absolute URL is refused. Clients
  that open sockets themselves, such as `node:http`, are not checked.
- An HTTP client created without a transport sends with the undici transport, which takes about half the CPU of
  `fetch`. `perf.transport: "fetch"` switches back, a client given its own transport keeps it, and the header names
  the one in use.

**Set up and tear down**

- Only the features and rules with a scenario in the load are set up: an untagged feature's `BeforeFeature` and
  `BeforeRule` hooks do not run. With workers, a `run` fixture, `BeforeRun` and `AfterRun` run once for the whole load.
- Each virtual user has its own `vu` fixtures, so a user can sign in once and keep its session. A step declared with
  `{ perf: "setup" }` runs in every iteration but is listed quietly, and its HTTP calls are not tabled as operations.
- A `BeforeRun` or `BeforeAll` hook that throws still has what was set up torn down. A tear-down that fails after
  the load keeps the figures: the summary names the fixture or hook, in how many users or workers it failed, and
  whether the smoke gate failed the same way, and the command exits 1.

**Read what it measured**

- The summary gives each scenario's, step's and HTTP operation's latency and errors. Same-named scenarios in two
  features are kept apart by their file. A step's time is split into its requests, by operation, and the rest (test
  code, fixtures, assertions, waits), and the summary compares its typical iterations with its slow ones.
- For a closed model without pacing, one line says latency is service time. A paced closed load counts the slots
  its users fell behind on as dropped.
- The load measures its generator: when the event loop is held up 50 ms or more (p99) for five seconds, the summary
  says the generator may be the bottleneck. With workers, it says so of the command's own process separately.
- With two or more groups the summary has a `Groups` block, and with `perf.periods` a `Periods` block that compares
  each target with the baseline, failed targets first.
- A live line shows users, iterations a second, p95, error rate and progress on a terminal while the load runs.

**Judge it**

- `perf.thresholds` bounds the run, a scenario, a step or an HTTP operation, and `perf.thresholds.periods` bounds one
  period. With none declared, the run's error rate must stay below 1%. A failed threshold exits 8.
- A threshold naming a scenario or step the load does not have is refused before it starts (AM3606). So is one whose
  scenario name two features share (AM3609), with the qualified form to copy:
  `"features/kiosk.feature: Order a coffee"`.
- `stopOnFail` stops a load whose bound keeps failing: it is checked once a second after its `delay`, and stops the
  load once it has failed for a `hold`, `dropped` bounds included. The summary names the bound and how long it failed.

**Keep examples and outputs**

- A few iterations of each scenario are kept in full as examples: its three slowest, the first three failures of
  each error group, and a typical one. The summary names an example under each scenario that failed. Iterations'
  console output is dropped except an example's; the smoke gate prints it as usual.
- Only the smoke gate records what each step asserted, since recording costs a load about a third of its
  throughput. `perf.assertionRecords: "all"`, or `--record-assertions` for one run, records it for every iteration,
  and the header, summary and report say that latencies include the cost.
- `--format json:<path>` writes the load-summary record, and `--format messages[:path]` the Messages stream with the
  record attached to the test run, which the report draws in its Load tab. Both paths are relative to the folder you
  run from. The load's iterations are never test cases, and `testRunFinished` has `success: false` when a threshold
  failed or the load was stopped.
- Everything the command writes is masked as its records are, on the terminal and in files, including the error it
  stops on and its warnings.

**Stop it**

- Ctrl-C stops the load with 130 and prints the figures so far. `perf.limits.duration` stops a load that runs past it
  (exit 1), and a worker that ends before its share is done stops the load (AM3608, exit 1). Either way the figures
  so far are printed and judged, and a threshold that also failed makes it 8.
- A load that is stopped, fails or reaches its end waits `perf.grace` (30 s) for what is still running, then abandons
  it and says how many iterations it left. It ends a worker still waiting, which fails the load. A request an
  abandoned iteration was waiting on is cancelled once the load is over. An interrupt during set-up or the smoke gate
  gives what is running the same grace, then exits 130 having measured nothing.
