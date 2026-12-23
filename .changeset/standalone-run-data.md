---
"@autometa/cli": minor
"@autometa/suite-tree": minor
"@autometa/executor": patch
"@autometa/project": patch
---

Run fixtures and `BeforeRun` / `AfterRun` work on the standalone runtime with workers: the run lives in the command's own process. `BeforeRun` runs there before any worker is started, only for the hooks a feature with something to run reaches, and the workers start with the environment as it is then. A `scope: "run"` fixture is built there once, on the first read by anyone, and each worker is sent a copy of its value, frozen as it is on one process. `AfterRun` and the run fixtures' cleanups run after the last worker has ended, also after Ctrl-C. A failed factory fails every reader, and a failed `BeforeRun` the features that reach it, as on one process.

In a worker a run fixture is read as an asynchronous one: a read the step's text does not show is `AM2517`, which names the fixture, and `ready(name)` waits for it. A value over 8 MB once encoded is warned about once (`AM2540`). A module variable that `BeforeRun` sets is not there for a step, which runs in another process: set `process.env`, or use a run fixture.

`FeatureHost` gains an optional `run`, how a process that is not the whole run reaches the one that is; a host that gives it is not refused with `AM2534`. `@autometa/project/testing` adds `behaviour/standalone-run-data` to `standaloneConformanceProjects`.
