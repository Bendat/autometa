---
"@autometa/executor": major
"@autometa/core": major
---

`getWorld()` and `tryGetWorld()` are removed. They returned the runner's own world, which in a suite tree is an empty object and not the world a step receives. **Breaking:** an import of either no longer resolves. A helper that is not handed the world calls the root's `current()`.
