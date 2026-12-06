---
"@autometa/cli": minor
---

A feature that cannot be placed (`AM2108`: a directory or `@scope` tag names a group the config does not declare) now fails that feature alone under `autometa run --standalone`, as it does under Vitest, Jest and Playwright (D-63), instead of stopping the whole run with exit code 2. The other features run, the console report lists the feature as a failed scenario, the exit code is 1, and `--format messages` writes it as a failed test-run hook (see the feature-failure record). The preflight of `autometa run` still prints the error but no longer stops the run for it, under any runner; `--strict` stops it with exit code 4. `autometa steps` and `autometa verify` still report it with exit code 2. `AUTOMETA_STANDALONE_LEGACY=1` keeps the earlier behaviour for this release.
