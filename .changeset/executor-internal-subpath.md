---
"@autometa/executor": major
---

Add the `@autometa/executor/internal` subpath, which is not public API and carries no semver promise. `createStepArgumentMatcher` and the `StepArgumentMatcher` type moved there from the package root, so the public API does not grow just for the CLI's `verify`. Import them from `@autometa/executor/internal` if you must; they may change in any release.
