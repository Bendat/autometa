---
"@autometa/suite-tree": patch
---

`AfterAll` and `AfterRun` hooks now end in teardown order: a group's hook before the root's, the one declared last first, and an explicit `order` respected. They ran in setup order before, because the order the runner reported them in was reversed a second time. The order no longer depends on which feature finishes first.
