---
"@autometa/suite-tree": minor
"@autometa/autometa": minor
---

Env and `requires` in the suite tree (slice 4). A node declares `env` (a schema, or a function of the parent's handle) and `requires` (a requirement set named in the config, or a list of keys of its env); `world.env` is typed per node, fixtures and hooks see it too, and a secret is not enumerable and is masked in errors, `log` and `attach`. A scenario that does not meet its node's `requires`, or an ancestor's, is skipped with the reason, or failed with AM2525 under `env.onMissing: "fail"`; the process hooks (`BeforeAll`, `AfterAll`, `BeforeRun`, `AfterRun`) of a node whose `requires` are not met do not run, and errors in teardown and cleanup are masked too. `defineEnv` and `e` are exported from `@autometa/autometa`. New codes AM2522, AM2523 and AM2525; AM2501 now covers step packs only.
