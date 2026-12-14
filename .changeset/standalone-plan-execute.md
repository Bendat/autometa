---
"@autometa/cli": patch
---

refactor(cli): split the standalone run into a plan and an execution (D-144)

`autometa run --standalone` now builds a plan first (the feature files, the project model, the compiled bundle with esbuild's metafile, the catalogue of definitions, and every feature registered) and then executes it in the same process. Nothing a run prints or returns changes. The module compiler's result carries the bundle's `metafile`, so a later slice can read the import graph.
