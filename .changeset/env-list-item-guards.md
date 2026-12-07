---
"@autometa/env": patch
---

`e.list(item)` now checks each parsed item against the item's `.narrow(...)` guards. A list with an item that fails (`MODES=safe,unsafe` for a list of `"safe"`) is reported as an invalid value naming the index of the item, where it was accepted before, against the type it declared.
