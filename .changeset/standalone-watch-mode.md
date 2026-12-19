---
"@autometa/cli": minor
---

feat(cli): `autometa run --watch` reruns the features a saved file reaches on the standalone runtime (D-152, D-153)

`--watch` on the standalone runtime starts a supervisor that watches the project and the keyboard and never loads the project's code. Every run, the first and each rerun, is an ordinary `autometa run` in a fresh process, told which files changed. The run decides what they reach with the plan its preflight built: a feature file is itself, a step file reaches the features bound to its definitions, a support, event, config, quarantine or `.env` file reaches every feature in the selection, and any other code file is placed by the import graph of the bundle (esbuild, in memory). A change during a run is queued, not cancelled; a rerun starts 100 ms after the last change. Keys on a terminal: `a` all, `f` failed, Enter again, `q` quit; Ctrl-C ends the watch with exit code 130. `AM3510` is the new error for a project folder that cannot be watched. Under Vitest, Jest and Playwright `--watch` keeps handing over to the runner.

`autometa verify --changed` uses the same import graph: a changed helper counts as a change to each step, support or event file that imports it, directly or through other files, and a helper nothing imports reaches no feature (it was named and left out before).

A step file that registers no definition itself (a shared suite or a helper listed in `roots.steps`) is placed by the files that import it, in watch mode and in `verify --changed`, instead of reaching nothing. The config is an entry of the import graph, so a file it imports reaches every feature.

Every run the watch starts repeats every option of `autometa run`, including `--no-exclude` and `--workers`; a spec lists the command's options and fails when one is neither repeated nor named as not repeated.

A step file that registers hooks and no steps (`hooks.steps.ts`) reruns the features its hooks apply to instead of "Nothing to rerun": every feature its node feeds for a hook with no `tags` or a run-level hook, and the features a `tags` expression selects for a tag-limited hook (every feature when the expression cannot be read). `autometa verify --changed` places such a file the same way.

With `--watch --workers n`, the features that failed in a worker are kept for the `f` key: the run reads each worker's scenario views, so a feature that failed to load in the main process (AM2108) no longer hides the ones that failed in workers, and a worker that ended on a feature file puts that file on the list.

A step file that registers a definition and also exports a value another step file imports reaches the features of both, in watch mode and in `verify --changed`: the files that import it are followed whatever it registers. A rerun also covers what a changed file affected in the run before, which the watch keeps in the cache folder (`watch/<session>/consumers.json`, one record for each watch: the supervisor makes a session id when the watch starts and gives it to every run in `AUTOMETA_WATCH_SESSION`, so two watches of one project do not overwrite each other; the watch removes its folder when it ends, and the next watch removes the ones a killed watch left more than a day ago), so removing the last hook of a file or narrowing a hook's `tags` reruns the features it used to apply to. Where there is no earlier load (`autometa verify --changed`, or the first run of a watch), a changed step file that registers nothing and that nothing imports reaches the whole selection, and the note says so.

The watcher lists the project itself, one `fs.watch` for each folder, and never looks into `node_modules`, `.git`, `.autometa`, the cache folder, `builder.outDir` or what `--format messages` writes. A folder that is removed while the watch reads the project (Node's own recursive watcher failed the whole watch on Linux with `ENOENT: scandir`) is skipped; `AM3510` stays for a project folder that cannot be read. The consumers record is written to a temporary file and renamed into place.

A hook with several `tags` entries reruns the features any one of them selects, as the run applies the hook (the entries are joined with `or`, by the executor's own `hookMatchesTags`, which `@autometa/executor` now exports), and not only those every entry selects.

A folder that is removed, moved out of the project or moved into an ignored folder while a watch runs is reported with every file the watcher had seen in it and below it (the system reports the folder alone, which no rerun reacts to), so removing a folder of step files reruns what their definitions served. An entry reached through a helper it imports (a hook that takes its tag expression from the helper) also reruns what it affected in the run before, so changing the helper from `@a` to `@b` reruns the features of both.
