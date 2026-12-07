---
"@autometa/suite-tree": patch
---

A cleanup registered with `cleanup.add` in a step or a scenario hook now runs with the node and scenario of the step that registered it, so it can read a step pack's private state (`state.connection.get()`) and the handles of a node's slots. It failed with AM2510 before, because the cleanups of a scenario ran outside any step. A callback that outlives the step or the cleanup is still refused.
