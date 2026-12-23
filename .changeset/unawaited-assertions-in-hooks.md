---
"@autometa/executor": patch
"@autometa/assertions": patch
"@autometa/suite-tree": patch
---

An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
poll the hook left running stops with it.
`ensure.soft` in a hook still fails at once.

Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.
