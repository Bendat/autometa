---
"@autometa/runner": minor
---

Group environments created with `builder.group("name")` now inherit the root-level steps and hooks registered on the environment they were derived from, so shared steps no longer need an `installCommonSteps(env)` style installer. The merge happens when the plan is read, so definitions registered before or after the group was created are included, each definition keeps its source file (module step scoping is unaffected), definitions installed on both environments from the same call site are de-duplicated, and hooks run once. A group's own steps take precedence over inherited ones with the same text. `fork()` stays an isolated copy.
