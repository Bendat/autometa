---
"@autometa/config": minor
"@autometa/cli": patch
---

`abortOnFail` on a load's threshold stops a load that keeps failing (D-207): the bound is checked once a second on
the figures so far, once its `delay` has passed, and the load stops only when it has failed on every check for a
`hold`. A check it passes starts the count again, so one slow second does not stop a load. `abortOnFail: true`
takes a 30s delay and a 10s hold; `abortOnFail: { delay, hold }` sets them, in ms or with a unit. The summary names
the bound and how long it had been failing, and the command exits with 8.
