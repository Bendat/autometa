---
"@autometa/executor": minor
"@autometa/assertions": minor
"@autometa/suite-tree": patch
---

An async assertion a hook does not await now fails that hook with `AM5001`, as it does a step. Before, the scenario
passed, and a standalone run then died after its summary with an uncaught `EnsureError`. This covers every kind of
hook, `BeforeRun`, `BeforeAll`, `AfterAll` and `AfterRun` included, and a suite tree's `cleanup.add` functions. A
poll the hook left running stops with it.
`ensure.soft` in a hook still fails at once.

Hooks now run in a scope of their own, so `tryGetStepScope()` returns one inside a hook, not only inside a step. The
scope's new `kind` is `"step"` or `"hook"`, and `ended` says whether it is over.

The shared state `@autometa/executor/step-scope` is now at version 2. Its owner (`@autometa/executor`) and its reader
(`@autometa/assertions`) move together: a process that holds copies from before and after this change fails with AM1021,
instead of an older copy of the assertions taking a hook's scope for a step's and collecting `ensure.soft` failures there.

In a suite-tree project the report is masked like any other failure: a registered secret in it is hidden, whether the
forgotten check was in a step, a hook, a cleanup or a fixture's teardown.
