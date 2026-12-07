---
"@autometa/suite-tree": patch
---

A package that wraps the factory a user wrote can list the user's function under `Symbol.for("@autometa/suite-tree/wraps")`, so the fixtures it reads are found when a step's dependencies are worked out instead of hidden behind the wrapper's own text.
