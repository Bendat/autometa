---
"@autometa/test-builder": minor
---

A feature scope that carries recorded bindings (`ScopeNode.bindings`) is built from them: each step runs the definition the plan bound it to and nothing is matched again, so every worker agrees with the plan about which definition a step runs. A step line the bindings do not cover is AM1010 (`RecordedBindingError`, thrown while the feature is registered). A recorded definition the scenario's steps environment does not have, or whose expression does not match the step's text, is AM1016: the step fails with that code when the scenario reaches it, and the rest of the file runs. A scope without bindings matches as before.
