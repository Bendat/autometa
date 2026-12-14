---
"@autometa/vitest-plugins": minor
"@autometa/jest-transformer": minor
"@autometa/playwright-loader": minor
---

A host package owns what the module it generates for a feature file imports. That module now imports the host (`vitest`, `@jest/globals`, `@playwright/test`) and the package's own `runtime` module by absolute path, and nothing else. The `runtime` module re-exports `execute` from the host's executor and `coordinateRunnerFeature` from `@autometa/runner`, so `@autometa/vitest-executor`, `@autometa/jest-executor` and `@autometa/runner` move from `peerDependencies` to `dependencies` of the Vitest plugin and the Jest transformer (the Playwright loader already had them), and the Playwright loader no longer looks the executor and the runner up from the project. A project lists `@autometa/autometa`, one host package and the host, and no longer needs to list `@autometa/runner` or an executor: pnpm's strict layout and Yarn Plug'n'Play hide a package the project does not list, so a project that did not list them failed with `Cannot find package '@autometa/runner'`. A project that still lists them keeps working. The installation page says what to list.
