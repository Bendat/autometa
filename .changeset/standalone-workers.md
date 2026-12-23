---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/project": patch
"@autometa/suite-tree": patch
---

Run feature files on worker processes: `test.workers` (a whole number, or `"auto"` for half the processors; `autometa run --workers <n|auto>` and the `AUTOMETA_WORKERS` environment variable override it) sets how many child processes the standalone runtime forks. The default is `1`, which forks nothing: the run is the command's own process, as it always was. With more, the main process plans the run once (the project, the compiled bundle, every feature) and hands feature files, one at a time and in file order, to workers that import the same bundle; a feature file is never split. The terminal report is the serial one: feature files print in the order they were handed out, whichever worker finishes first, and the summary line ends with `| Workers: n`. What a worker writes to its own stdout or stderr is passed through with its number in front (`[2] listening on 4010`).

`worker` scope, `BeforeAll` and `AfterAll` are the worker process's: a worker fixture is built once for each worker, however many files that worker runs, and closed when it ends. A worker that dies costs its file and never the run's other files: the scenario in flight fails with `AM3501`, the scenarios of the file that had not started are skipped with the reason `worker-ended`, a new worker takes its place, and the run exits `1`. A worker that does not exit after its teardown is killed after two seconds with the warning `AM3502`; a worker that cannot be started, or that speaks another protocol version, stops the run with `AM3503`. Ctrl-C asks the workers to finish their scenario and tear down, reports what ran and exits `130`; a second Ctrl-C kills them. An invalid `AUTOMETA_WORKERS` is `AM1024` (exit code 2); `--workers` or `AUTOMETA_WORKERS` under Vitest, Jest or Playwright does nothing and says so once with `AM3504`. `--format messages` with more than one worker is a usage error until the Messages stream is written with workers.

`@autometa/project/testing` exports `standaloneConformanceProjects`, the fixture projects that only the standalone runtime runs, with `behaviour/standalone-workers`.
