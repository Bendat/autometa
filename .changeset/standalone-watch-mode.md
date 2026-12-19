---
"@autometa/cli": minor
---

feat(cli): `autometa run --watch` reruns the features a saved file reaches on the standalone runtime (D-152, D-153)

`--watch` on the standalone runtime starts a supervisor that watches the project and the keyboard and never loads the project's code. Every run, the first and each rerun, is an ordinary `autometa run` in a fresh process, told which files changed. The run decides what they reach with the plan its preflight built: a feature file is itself, a step file reaches the features bound to its definitions, a support, event, config, quarantine or `.env` file reaches every feature in the selection, and any other code file is placed by the import graph of the bundle (esbuild, in memory). A change during a run is queued, not cancelled; a rerun starts 100 ms after the last change. Keys on a terminal: `a` all, `f` failed, Enter again, `q` quit; Ctrl-C ends the watch with exit code 130. `AM3510` is the new error for a project folder that cannot be watched. Under Vitest, Jest and Playwright `--watch` keeps handing over to the runner.

`autometa verify --changed` uses the same import graph: a changed helper counts as a change to each step, support or event file that imports it, directly or through other files, and a helper nothing imports reaches no feature (it was named and left out before).

A step file that registers no definition itself (a shared suite or a helper listed in `roots.steps`) is placed by the files that import it, in watch mode and in `verify --changed`, instead of reaching nothing. The config is an entry of the import graph, so a file it imports reaches every feature.

Every run the watch starts repeats every option of `autometa run`, including `--no-exclude` and `--workers`; a spec lists the command's options and fails when one is neither repeated nor named as not repeated.
