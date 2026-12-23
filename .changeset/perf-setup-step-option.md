---
"@autometa/scopes": minor
"@autometa/suite-tree": minor
"@autometa/cli": patch
---

A step definition can say it is a load's set-up with `{ perf: "setup" }`. In a load the step still runs in every
iteration and its failures count, but it is listed quietly under its scenario and its HTTP calls are not tabled as
operations. Every other step, a `Given` included, is timed. Ordinary runs ignore the option. Any other value is
refused when the step is registered (AM2502).
