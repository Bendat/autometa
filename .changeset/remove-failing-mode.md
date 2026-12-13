---
"@autometa/scopes": major
"@autometa/runner": major
"@autometa/executor": major
"@autometa/vitest-executor": patch
"@autometa/project": patch
---

Remove the `failing` mode. `@failing` and `@fails` are plain tags: a scenario that carries one runs and reports what it does, and a failure fails the run. Before, they inverted the result, so a broken scenario looked green.

- `@autometa/scopes`: `"failing"` leaves `ExecutionMode`, and `.failing` leaves `Scenario`, `Feature`, `Rule`, steps and hooks in the scopes DSL (`ExecutableScopeFn`, `StepDsl`). Calling `.failing(...)` is now a type error and a `TypeError` at run time.
- `@autometa/runner`: the same `.failing` variant leaves the runner's step and hook DSLs.
- `@autometa/executor`: `resolveModeFromTags` no longer maps `@failing` or `@fails` to a mode, so `resolveModeFromTags("default", ["@failing"])` is `"default"`. `TestFn` has no `failing` or `fails`, and `selectTestByMode` has no `"failing"` case; the wrapping that made a failing scenario pass is deleted. `ModeTagOrigin` and the `origin` argument are kept and unused.
- `@autometa/vitest-executor`: the runtime no longer forwards Vitest's `test.fails` and `test.failing`.
- `@autometa/project`: the plan's `AM2402` warning for a leftover `@failing` or `@fails` tag now says the tag does nothing since 1.0, and shows the quarantine entry to write. Its code and exit codes are unchanged.

Migrate each tag to an entry in `autometa.quarantine.json` with a reason, an owner and the day it began, and write `.failing(...)` as the plain form. See the migration guide, "`@failing`, `@fails` and `.failing` become quarantine entries".
