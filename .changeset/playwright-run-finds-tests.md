---
"@autometa/cli": patch
"@autometa/playwright-loader": patch
---

`autometa run` finds a Playwright project's tests. It used to pass the feature files to Playwright as file filters, but Playwright only knows the project's spec files, so it reported "No tests found". The CLI now starts Playwright with the loader registered and no feature files, and carries a selection (feature paths, `-g` and `-m`) in a JSON file named by `AUTOMETA_FEATURES`, read once per process; the loader imports every other feature as an empty module. A path that names no feature file stops the run with AM1019 and exit code 2. A selection file that cannot be read or is not a list stops loading with AM1020.
