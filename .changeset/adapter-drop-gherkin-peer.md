---
"@autometa/vitest-plugins": patch
"@autometa/jest-transformer": patch
---

The Vitest plugin and the Jest transformer no longer declare `@autometa/gherkin` as a peer dependency: the code they load never imports it, so a project that only needs the runner no longer has to install it, or the `@cucumber/*` packages it brings in, just to load features. The Vitest and Jest install steps now list `@autometa/runner`, which the generated feature modules import from the project.
