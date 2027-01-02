---
"@autometa/messages": minor
---

Performance mode: the load-summary record, one per load, with its media type
(`application/vnd.autometa.load-summary+json`) and JSON schema (`LOAD_SUMMARY_SCHEMA`, `loadSummaryAttachment`).
`autometa perf --format json:<path>` writes it alone, and the Messages stream attaches it to the test run.

- **The load as run:** its `groups` (each with its model, start, warm-up and measured span; a load with `perf.model`
  is one group, `default`), its `periods`, the seed, the environment and its targets, how many `workers` carried it,
  and its `arrivals`, with the slots a paced load dropped.
- **Latency:** a histogram per scenario, step and HTTP operation, kept as `offset` and `counts`. Each scenario and
  step carries its feature's `uri`, so two of one name in two features are two entries.
- **Where a step's time goes:** its `totalMs`, `meanMs` and `operations` (the HTTP calls it made, by operation), its
  `parts` per chart bar and its `bands`, the mean parts of its typical iterations and its slow ones. A step keeps its
  eight operations with the most time, and any a threshold names, and folds the rest into `otherOperations`, so the
  record stays small and every figure still adds up.
- **Over time:** a `series` of at most 600 windows, each with every group's arrivals, completed iterations, errors,
  drops and active users, and the p95 of each bounded target and each scenario (up to 40 scenarios).
- **The verdict:** each threshold's outcome, with the bound read as `comparison` and `figure` in the unit it was
  measured in, `stopOnFail` when it was declared with it, and the `uri` a scenario threshold resolved to. `stoppedBy`
  says what stopped the load: a `stopOnFail` bound, `{ worker, error }` or `{ limit: "duration", durationMs }`.
- **The generator:** an optional `generator`, the load generator's event-loop delay and CPU, and with workers
  `generator.mainProcess`, the command's own process apart from the workers.
- **Examples:** `exemplars`, the iterations the load kept in full, each as a scenario view. In those views,
  `ViewAttachment.body` holds a text attachment's body, masked and capped.
- **What went wrong after:** `teardownFailures`, each with the fixture (and its scope) or hook that failed, or the
  worker that ended while tearing down, its masked error and how many users or workers it failed in. It is absent when
  every tear-down passed. `assertionRecords: "all"` marks a load that recorded every iteration's assertions.

`MessagesMapper.finish` takes `attachments`, records of the run as a whole such as this one, each written as an
attachment of the test run right before `testRunFinished`. `@autometa/messages/internal` holds the wording the cli
and the report share for a load; it is not public API.
