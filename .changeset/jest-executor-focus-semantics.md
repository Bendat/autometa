---
"@autometa/jest-executor": patch
---

The Jest runtime now declares `focusRequiresRunnableTest: true`: in Jest a `describe.only` whose tests are all skipped focuses nothing, so the executor keeps choosing a scenario outside it to report the skipped scenarios of the feature, instead of treating the feature as one where nothing runs.
