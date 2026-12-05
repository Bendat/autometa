---
"@autometa/project": minor
"@autometa/scopes": minor
---

The plan resolves an outline's rows from the Examples blocks the tag expression keeps, and no others. With `-t @smoke` an outline whose `@smoke` block binds and whose `@wip` block has an undefined or ambiguous step no longer reports that step in `autometa steps`, `autometa verify` or the preflight of `autometa run`, because a run never executes that row. The model records it: an outline scenario has `keptBlocks` (the Examples blocks the expression keeps, absent when all run), and an outline step has `expansionBlocks` beside `expansions` (the blocks that give each text; only for an outline with more than one block). `rowsThatRun(step, keptBlocks)` is the one split of a step's texts into those that run and those that do not. Usage is unchanged: a definition only an excluded row uses is not reported unused. Recorded bindings hold only the rows that run, and `{ rows }` names the others in `skipped`. A step with more distinct texts than the model keeps (25) is now sampled across the Examples blocks rather than from the first rows in the file. The model and manifest shape change (D-65).
