---
"@autometa/executor": patch
---

Enforce `timeout` on individual hooks and steps. A hook or step that does not settle in time now fails with an `ExecutionTimeoutError` that names it (previously these options were stored but ignored and only feature, rule and scenario timeouts applied).
