---
"@autometa/suite-tree": minor
"@autometa/autometa": minor
"@autometa/project": minor
"@autometa/http": minor
---

A fixture can have the scope `vu`: one instance for each virtual user of a load, built on the user's first read, kept for
its iterations and torn down when the load ends. A build that fails is tried again in the user's next iteration. On every
other run there is one user per process, and `vu` behaves as `worker`.

- It reads fixtures of `run`, `worker` and `vu` scope. A `worker`, `run` or `feature` fixture cannot read it (AM2513).
- `unique` on a `vu` fixture's world gives each user names of its own.
