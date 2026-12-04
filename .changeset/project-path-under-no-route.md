---
"@autometa/project": patch
---

`isPathUnder` now answers false when there is no relative route between the file and the root (one absolute and one relative, different drives, or a root that climbs above the base with `..`), instead of mistaking the unchanged target for a route.
