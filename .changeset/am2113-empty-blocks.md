---
"@autometa/project": minor
"@autometa/cli": patch
---

A block of a feature file that holds nothing to run is a warning, AM2113: a scenario or an outline with no steps, an outline with no example rows, a `Rule:` with no scenarios, a feature with no scenarios, or a Background with no steps. `autometa verify`, `autometa steps` and the preflight of `autometa run` print it with the file and line of the block. It is not an error: `verify` still exits `0`, and `--strict` exits `4`. The project model gains `emptyBlocks` on each feature, and the CLI prints the file and line of a located preflight warning.
