---
"@autometa/cli": minor
---

`autometa run` now checks the project before it starts a service or a runner (the preflight). It loads the project with its step files, plans it, and prints the findings to standard error, grouped by kind and file. A project with nothing to report prints nothing. Config, selection and load errors (a step file that throws, `AM1109`; a guard violation, `AM1108`) stop the run with exit code `2` or `3`, and `3` outranks `2`. Undefined, ambiguous and out-of-scope steps and the warnings `AM1101` to `AM1105` are printed and the run continues; `--strict` stops with the new exit code `4`. Skip it with `--no-preflight` or `AUTOMETA_PREFLIGHT=0` (for one minor release). It does not run under `--dry-run` and runs once at startup under `--watch`. Step files are now imported in the CLI process for Vitest, Jest and Playwright runs too, which adds roughly 150 to 230 milliseconds to a small project.
