---
"@autometa/suite-tree": major
---

A second `defineSuite()` from another file now throws AM2533 (a load error, exit code 3), naming both call sites. Before, the second call silently replaced the first, so a project with roots in two files loaded and ran with the first root's steps and hooks missing. It now fails to load.

Breaking: a project has one root. Keep one `defineSuite()` per project, in the file the config's `roots.steps` lists first. Declare the rest of the tree from it with `root.group(...)` and `group.module(...)`, or share steps through a step pack (`defineStepPack`, attached with `use`). The same file evaluated again (a re-import, a watch reload) still replaces its root, and a host that loads a project again resets the registry first, as before.
