---
"@autometa/vitest-plugins": patch
---

Fix a config that sits above the Vite root, which discovery has found since PR 554. Module group roots now resolve against the config's folder instead of the Vite root, so group and module scoping and the choice of steps environment match the CLI. Step and event globs outside the Vite root are emitted relative to the feature file (`../steps/**`) instead of as `/repo/steps/**`, which Vite would have resolved against its own root and found nothing.
