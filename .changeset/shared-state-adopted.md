---
"@autometa/suite-tree": patch
"@autometa/executor": patch
"@autometa/assertions": patch
"@autometa/events": patch
"@autometa/env": patch
"@autometa/http": patch
---

State that copies of the package share is kept through `sharedState` from `@autometa/errors`, under the names `@autometa/<package>/<name>`: nothing changes for a suite.

The suite tree's registry, epoch and internal maps, the executor's host-end handlers, step scope, attachment context, attach function and thrown relay, the `ensure.all` scope of assertions, the event bus, env's redactor and http's error view and ledger were kept on `globalThis` under keys in three styles (`Symbol.for("@autometa/...")`, a `"__AUTOMETA_..."` string, and a `Symbol.for` with a path of its own). They are now entries of one table, each with the version of its shape, so a process that holds two releases that disagree about one of them fails with AM1021 at the call that found out, instead of reading nothing. Packages that read a state without importing its owner (assertions reads the step scope, http reads the attach function and the introspection flag) call `sharedState(...).read()`.

`@autometa/events` and `@autometa/assertions` gain `@autometa/errors` as a dependency. The old keys are not read: a process that mixes releases from before and after this change does not share these states between them.
