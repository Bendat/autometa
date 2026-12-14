---
"@autometa/suite-tree": major
"@autometa/autometa": major
---

A node's `current()` answers a step or hook of that node or of a node below it, while that step runs. **Breaking:** called while a step of another node runs (a sibling's, or an inherited step of the root in the node's own feature), it throws AM2502; it returned that step's world under the node's type, where the node's own fixtures read `undefined`. Call the `current()` of the node that declares the step, or the root's. Called after its step ended (a promise nobody awaited, a timer, a listener on something a fixture opened), it throws AM2502; it returned the ended step's world, which for a listener on a worker-scoped fixture was another scenario's. A cleanup a step registered is not affected.
