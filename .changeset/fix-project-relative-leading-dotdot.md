---
"@autometa/project": patch
---

Fix `relativePath` when `from` starts with `..` segments that `to` does not share. Such a route depends on the name of the base folder, so there is no relative answer and the target is returned unchanged (as it already is for mixed absolute and relative inputs). Before, `relativePath("..", "src")` gave `../src`. Shared leading `..` segments still resolve as `path.posix.relative` does.
