---
"@autometa/playwright-loader": minor
---

The Playwright loader now reads the project the way every Autometa runner will: a manifest named by `AUTOMETA_MANIFEST`, or the project resolved from the config in the worker. A feature loads only the step files its node can see, and nothing about the project is written into the generated module. Behaviour changes: `stepScoping: "scoped"` now scopes, and each feature runs in its group's steps environment; the resolved Autometa config (`test.tagFilter`, `test.timeout`) now reaches the executor, where the previous bridge ran with an empty config; a project with no config fails with `AM1001` instead of falling back to guessed step folders; a feature's uri is relative to the project root; step files load in the order the roots list them; `AUTOMETA_BRIDGE_DEBUG` output is removed. The previous bridge is kept for one minor release: set `AUTOMETA_PLAYWRIGHT_LEGACY=1`.
