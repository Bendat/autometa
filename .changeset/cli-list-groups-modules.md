---
"@autometa/cli": minor
---

feat(cli): add `autometa list`, a machine-readable listing of groups and modules for CI job matrices

- `autometa list [--groups] [--modules] [--json]` lists what `autometa run -g/-m` would run. It loads the project through `@autometa/project`, and honours `-c`, `-e`, `-g`, `-m` and `-t`.
- `--json` prints a stable, versioned document (`autometa.list/v1`) with counts, an `empty` flag and the exact `autometa run` arguments for each group and module.
- `--format github-matrix [--by group|module]` prints a ready-made `strategy.matrix`, leaving out anything the tag expression leaves with no scenarios.
- An unknown group or module is AM1201, AM1202 or AM1203 and exits 2, as is an invalid tag expression (AM1206).
