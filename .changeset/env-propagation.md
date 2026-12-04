---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/jest-transformer": patch
---

feat(cli): pass `-e/--environment` through to spawned native runners

- The CLI forwards the selected environment to Vitest, Jest and Playwright as `AUTOMETA_ENVIRONMENT`, the same way `--tags` and `--dry-run` are forwarded. Previously the runner rediscovered the config and fell back to the default profile.
- `@autometa/config` reads `AUTOMETA_ENVIRONMENT` in `Config.resolve()` (new `ENVIRONMENT_ENV_VAR` and `resolveEnvironmentOverride` exports), so the Vitest plugin, Jest transformer and Playwright loader all honour it.
- Precedence: explicit `environment` resolve option, then `AUTOMETA_ENVIRONMENT`, then the config's `environment(selector)` detectors, then `default`.
- The Jest transformer cache key now includes `AUTOMETA_ENVIRONMENT`.
- `-c/--config` is not forwarded yet; runners still discover the config themselves.
