---
"@autometa/suite-tree": minor
"@autometa/scopes": minor
"@autometa/http": patch
---

Performance mode: a fixture can have the scope `vu`, one instance for each virtual user of a load. It is built on the
user's first read, kept for the user's iterations and torn down when the load ends or is stopped, so a user signs in
once. A build that fails is tried again in the user's next iteration. Each worker and each load group has its own
users, and the smoke gate is a user of its own. On every other run there is one user per process, and `vu` behaves as
`worker`.

- A `vu` fixture reads fixtures of `run`, `worker` and `vu` scope. A `worker`, `run` or `feature` fixture cannot read
  it (AM2513). `unique` on a `vu` fixture's world gives each user names of its own.
- A step definition can say it is a load's set-up with `{ perf: "setup" }`. In a load the step still runs in every
  iteration and its failures count, but it is listed quietly under its scenario and its HTTP calls are not tabled as
  operations. Every other step, a `Given` included, is timed. Ordinary runs ignore the option, and any other value is
  refused when the step is registered (AM2502).
- An HTTP client of a `vu` fixture that is used after its user has ended says so. During a load, the fetch and undici
  transports check each redirect hop against the load's targets before following it; nothing changes without a load.
