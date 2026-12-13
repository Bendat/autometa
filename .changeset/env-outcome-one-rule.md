---
"@autometa/suite-tree": patch
---

The run's decision about a node's env (run it, skip it with a reason, or fail it with AM2524 or AM2525) is now one pure function, `envOutcome`, which the executor asks at a feature's first scenario. It is exported from `@autometa/suite-tree/internal` (not public API) so that `autometa env check` can report what a run would do by the same code. No message, code or exit code changes.
