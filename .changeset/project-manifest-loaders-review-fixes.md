---
"@autometa/project": minor
"@autometa/playwright-loader": patch
---

Review fixes for the project manifest and the runner adapters. Manifests are written under `manifests/<project key>/<rev>.json`, where the key is a hash of the project root (`projectCacheKey`), so two checkouts that share a cache folder (an absolute `AUTOMETA_CACHE_DIR` or `AUTOMETA_HOME`) and have identical files no longer overwrite one manifest. A step file that a support, events or app root also matches stays in the steps list, so the Vitest, Jest and Playwright adapters import it. The Playwright loader keeps a dependency or test file that a root names explicitly (`roots.steps: ["node_modules/@org/steps/index.js"]`) and still skips ones a folder root finds. `clearProjectCache()` is no longer undone by a load that was still running, and a different `loaded.config` instance for the same file is a different project. `featureEntrySync` throws `AM1015` when the loader returns a promise. A validation error that an ES module config raises is recognised across the ES and CommonJS copies of `@autometa/errors`, so it keeps exit code 1 instead of becoming `AM1002`.
