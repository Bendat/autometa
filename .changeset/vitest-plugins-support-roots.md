---
"@autometa/vitest-plugins": minor
---

The Vitest plugin now imports the support roots (`roots.support`, `parameterTypes`, `hooks`, `app` and any other code root) before a feature's step files, as the standalone runtime does. Set `legacy: true` for one release to keep the old transform.
