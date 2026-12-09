---
"@autometa/suite-tree": minor
---

A second `defineSuite()` from another file now throws AM2533 (a load error, exit code 3), naming both call sites. A project has one root: before, the second call replaced the first and its steps and hooks were lost with no message. The same file evaluated again (a re-import, a watch reload) still replaces its root, and a host that loads a project again resets the registry first, as before.
