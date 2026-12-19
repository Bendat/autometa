---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/project": minor
---

Keep feature files apart in a run with workers, show how the run goes, and reserve the `@perf` tags. A feature file with a `@serial` tag (on the feature, a rule, a scenario, an outline or an Examples block) or one that the new `test.serial` list names (paths or globs relative to the project root, files or folders) runs last and alone: the files that are not serial run first on the workers, and when the last of them is done every worker but one is ended (`AfterAll` and worker fixtures close) and the serial files run one after another, in file order, on the one that is left. The terminal report follows that order. With one worker nothing changes. The worker that is left starts the serial files only after every worker that was ended has finished its teardown (or has gone), so nothing a teardown holds is still in use. A run never starts more workers than it has files that are not serial, and the summary's `| Workers: n` shows the number that was started.

An entry of `test.serial` is matched against the feature files the run has, not against the disk, so `"."`, a folder or a glob covers a feature under a hidden folder (`roots.features: [".specs/features"]`) as it does any other. A feature outside the project root (a feature root or a group root such as `../shared/features`) is covered the same way, by an entry that starts with `../`; such a feature is no longer left out of the match, so its entry no longer gives `AM1027` and the file runs alone.

`AM1027` (warning, exit `4` under `--strict`) is a `test.serial` entry that matches no feature file, found by `autometa verify` and the preflight of `autometa run`.

On a terminal, a run with workers draws one status line below its output, redrawn in place: `Running 3 of 18 features on 4 workers · 31 passed · 1 failed · a.feature, b.feature`. It is cleared before anything else is written, and is not drawn on CI, a pipe or a file. A worker now masks its own stdout and stderr with the secrets it registered before it sends them, and the main process masks them again with its own.

The tag `@perf` and every tag that starts with `@perf:` are reserved for the performance mode and do nothing: `AM1028` (warning, exit `4` under `--strict`) names the tag and asks for a rename, from `autometa verify`, `autometa steps` and the preflight. The CLI reference gains a "Reserved tags" section, and there is a how-to page, "Run feature files in parallel".

`AM1029` (error, exit `2`) is an entry of `test.serial` that names no path: empty, blank or only slashes. `"."` or `"./"` is the project root, so every file runs alone. `@autometa/config` exports `SERIAL_BLANK_CODE` and `serialEntryPath`.

`@autometa/project` exports `AM1027`, `AM1028` and the type `ReservedTagUse`; a feature of the model carries `reservedTags`.
