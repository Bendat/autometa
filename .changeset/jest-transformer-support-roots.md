---
"@autometa/jest-transformer": minor
---

The Jest transformer now requires the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) between the events and a feature's step files, as the standalone runtime does. Set `legacy: true` for one release to keep the old transformer.
