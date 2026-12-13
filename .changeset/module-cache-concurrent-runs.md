---
"@autometa/cli": minor
"@autometa/config": patch
---

Two `autometa run` processes in one project no longer clash on the module cache. Each run now bundles into a folder of its own (`modules/<format>/<host>-<pid>-<random>/`, which holds the aggregate entry too), so a second run no longer removes the bundle the first is importing (AM1109 "Cannot find module .../__modules__.cjs"). A run removes its own folder when the process exits and clears the folders of runs that are gone. The compiled config is now written to a temporary file and renamed, so a run never loads half of it. `builder.outDir` still works, with the run folder inside it, and the `outDir` that `builder.hooks` receive is now that run folder, not `<outDir>/<format>`. A cache folder outside the project (`AUTOMETA_CACHE_DIR` in the OS temp folder) now works: packages the bundle leaves out are resolved from your files at build time, so `@autometa/core` is found instead of failing with AM1002.
