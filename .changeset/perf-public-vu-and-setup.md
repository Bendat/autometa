---
"@autometa/suite-tree": minor
"@autometa/scopes": minor
"@autometa/http": patch
---

Performance mode: a fixture can have the scope `vu`, one instance for each virtual user of a load, built on the user's
first read, kept for its iterations and torn down when the load ends; on every other run there is one user per
process, and `vu` behaves as `worker`. It reads fixtures of `run`, `worker` and `vu` scope, and a `worker`, `run` or
`feature` fixture cannot read it (AM2513). A step definition can say it is a load's set-up with `{ perf: "setup" }`:
in a load it still runs in every iteration and its failures count, but it is listed quietly under its scenario and its
HTTP calls are not tabled as operations. Ordinary runs ignore the option, and any other value is refused (AM2502). An
HTTP client of a `vu` fixture that is used after its user has ended says so.
