---
"@autometa/playwright-executor": patch
---

Report a feature where every scenario is skipped from the Playwright runner process only. Playwright loads spec files in the runner process and again in every worker, so the feature's events would otherwise be emitted once per process.
