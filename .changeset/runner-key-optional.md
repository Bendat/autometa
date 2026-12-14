---
"@autometa/config": minor
"@autometa/cli": minor
---

The config's `runner` key is optional, and `"standalone"` is a valid value for it. With no `runner`, or with `runner: "standalone"`, `autometa run` uses the built-in runtime, as `--standalone` does; a config that names `"vitest"`, `"jest"` or `"playwright"` runs on that host exactly as before. `--standalone` still forces the built-in runtime whatever the config names. `autometa run` no longer picks a host from a `vitest.config.*`, `jest.config.*` or `playwright.config.*` file in the project: no valid config could reach that fallback before, because `runner` was required, so no existing project changes. Documented in the configuration and CLI references.
