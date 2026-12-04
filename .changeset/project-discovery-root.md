---
"@autometa/project": minor
"@autometa/cli": minor
"@autometa/config": minor
---

feat(project): shared config discovery, the project root rule, and unknown-key checks

- New package `@autometa/project` with `findConfig`, `requireConfig` and `resolveProjectRoot`. Config is found with `-c/--config`, then `AUTOMETA_CONFIG`, then an upward search of at most 50 folders (`autometa.config.<ext>`, then the shortest `autometa.<name>.config.<ext>`). A missing explicit file is `AM1001` and exits with code 2.
- The folder holding the config is the project root. The CLI now resolves `roots`, group roots, `events` and globs from the config against it, not against the folder you run from. Patterns typed on the command line stay relative to the folder you run from. Native runners still start where you ran the command and receive absolute feature patterns when the two differ.
- `AM1006` is a temporary warning, printed once per run, when a config path exists under the working folder but now resolves elsewhere. It names the entry and both locations, and is removed in a later minor release.
- `autometa run -c <file>` now reaches Vitest, Jest and Playwright: the CLI sets the absolute path of the loaded config as `AUTOMETA_CONFIG` for the runner it starts.
- Unknown config keys are reported as `AM1004`: a key close to a known one is an error with a "did you mean" hint, any other is a warning, and the new `--strict` flag makes every unknown key an error (exit code 2). `@autometa/config` adds `Config.source` (the raw `defineConfig` input) and `findUnknownConfigKeys`.
- The CLI cache is now `node_modules/.cache/autometa` in the nearest `node_modules` at or above the project root, so bundled modules resolve the project's dependencies from a subfolder or a monorepo package.
