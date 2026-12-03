---
"@autometa/cli": minor
"@autometa/config": minor
"@autometa/jest-transformer": patch
"@autometa/playwright-loader": patch
---

feat(cli): add runtime tag filtering with `--tags` and environment overrides

- New `autometa run -t, --tags <expression>` option.
- `AUTOMETA_TAGS` (and `CUCUMBER_FILTER_TAGS` for parity with v0) override `test.tagFilter`.
- Precedence: `--tags`, `AUTOMETA_TAGS`, `CUCUMBER_FILTER_TAGS`, then `test.tagFilter`.
- `@autometa/config` applies the override in `Config.resolve()` (new `tags` resolve option and `resolveTagFilterOverride` helper), so the standalone runtime and the Vitest, Jest and Playwright integrations all honour it. The CLI forwards `--tags` to spawned native runners via `AUTOMETA_TAGS`.
- The Jest transformer now has a cache key that includes the tag override environment variables, so changing them no longer reuses stale compiled features.
- The Playwright bridge applies the same tag override to its runtime config.
