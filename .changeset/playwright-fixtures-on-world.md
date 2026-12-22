---
"@autometa/suite-tree": minor
"@autometa/playwright-executor": minor
"@autometa/playwright-loader": minor
"@autometa/executor": minor
---

On Playwright, a scenario's world has the test's own `page`, `context`, `request` and `browserName`, under those names, for steps, scenario hooks, `function` handlers (`this.page`) and scenario-scoped fixtures. `request` and `browserName` are always there. A group or module (or the root) says which scenarios need a browser with `playwright: ["page"]` (which gives `context` too) or `["context"]`; the nodes below inherit it. Reading `page` or `context` without it is AM2538, and reading any of the four on another runner is AM2539. The types come from `import "@autometa/playwright-loader/world"`.

**Breaking:** `page`, `context`, `request` and `browserName` are built-in names of the world on every runner, so a fixture with one of those names is now refused (AM2511). Rename it.

`@autometa/playwright-loader` now depends on `@autometa/suite-tree`, and `@autometa/executor/internal` carries the running test's fixtures from the Playwright executor to the world.
