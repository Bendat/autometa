---
"@autometa/cli": patch
---

`autometa list` leaves out the scenarios `test.skipTag` skips (`@skip` by default) from its counts, matrices and shards,
and says how many once: a line in the text listing, `skipped` in the JSON, stderr with `--format github-matrix`.
