---
"@autometa/config": minor
"@autometa/executor": minor
"@autometa/events": minor
"@autometa/playwright-executor": minor
---

**A scenario tagged `@skip` no longer runs.** A scenario, rule or feature tagged `@skip` is now reported as skipped, with the reason `skip-tag`, on the standalone runtime, Vitest, Jest and Playwright. If your project uses `@skip` for something else, those scenarios stop running: set `test.skipTag` to another tag expression, or to `""` to turn the rule off.

`test.skipTag` is a new key, `"@skip"` by default. It applies after the selection, so `--tags @skip` does not run those scenarios either. A scenario the tag filter leaves out keeps the reason `tag-filter`, whether or not it is also tagged `@skip`; `skip-tag` no longer means "left out by a filter and tagged `@skip`".
