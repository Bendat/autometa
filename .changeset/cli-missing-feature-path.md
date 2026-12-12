---
"@autometa/cli": patch
"@autometa/project": patch
---

`autometa run` now stops when a feature path typed on the command line does not exist. The error names the path, and the run exits with code `2`, the usage-error code, so a typo in a path is no longer reported as a failed test. Before, `autometa run --standalone features/nope.feature` printed `AM1205` as a warning and exited `1`. The check runs before the config loads, so the standalone runtime, Vitest, Jest and Playwright all give the same answer, and one error names every missing path. The new code is `AM1207`. A glob that matches no file is unchanged: it still reports `AM1205` (or `AM1019` under Playwright). `@autometa/project` exports the `AM1207` diagnostic code.
