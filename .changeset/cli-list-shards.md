---
"@autometa/cli": minor
---

feat(cli): `autometa list --by feature` and `--shards N`, to split a suite into CI jobs by feature file

- `--features` (or `--by feature` with `text` or `json`) lists the feature files with something to run, each with its scenario count, weight and exact `autometa run` arguments.
- `--format github-matrix --by feature` makes one job per feature file.
- `--shards N` splits the feature files into at most `N` jobs of about the same weight (scenarios, with an outline counting one per example row), deterministically: the same project and flags always give the same shards. In a matrix each job runs `autometa run <flags> <paths>`; in JSON the listing gains `features` and `shards`.
- An invalid `--shards` value, or `--shards` with `--by group` or `--by module`, is a usage error and exits 2.
