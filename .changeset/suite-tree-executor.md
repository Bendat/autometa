---
"@autometa/suite-tree": minor
"@autometa/project": minor
---

Run a project written as a suite tree. `@autometa/suite-tree` installs an executor that builds, for each feature, a runner environment from the steps and hooks the feature's node can see, so the standalone runtime, Vitest, Jest, Playwright and the Messages stream run a tree with no adapter of their own. A step receives its parameters and then a world with `ensure` (`toBe`, `toEqual` and the node's matchers and facets, hard or soft), `is`, `log`, `attach`, `skip`, `signal`, `cleanup` (after the After hooks, last added first), `scenario`, `step`, `table` and `docString`; `node.current()` returns the world of the running step. `Before`, `After`, `BeforeStep`, `AfterStep`, `BeforeFeature` and `AfterFeature` run; `BeforeRun`, `AfterRun`, `BeforeAll` and `AfterAll` stop the feature with the new error `AM2505` until the scoped world arrives. `@autometa/project` binds a feature on a tree against its node's steps and stops with the new error `AM2506` when the process has no executor for the tree. Under global step scoping a node's own step is now offered before one it inherits.
