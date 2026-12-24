---
"@autometa/suite-tree": minor
"@autometa/autometa": minor
---

`unique` is on every world from worker scope down, not only a scenario's: `BeforeAll`, `BeforeFeature`, `BeforeRule` and their `After` hooks, and worker- and feature-scoped fixtures, so a fixture that seeds data once per feature can mint collision-free ids.

- A name is stable for the lifetime of the world it was asked on: `unique.int("order")` on a feature's world is one value all feature long, on a worker's all worker long.
- Each scope has its own names; a scenario's `unique.id("order")` is not its feature's.
- Values are unique across the run, scopes and workers. A run-scoped fixture and `BeforeRun` have no `unique`.
