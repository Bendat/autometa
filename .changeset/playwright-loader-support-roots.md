---
"@autometa/playwright-loader": minor
---

The Playwright loader now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does. Files a code root names one by one stay exempt from the `node_modules` and `*.spec.*` exclusions.
