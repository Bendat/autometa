---
"@autometa/suite-tree": patch
---

A fixture whose factory never finishes before its scope ends is abandoned with its cleanups: what the factory had registered with `cleanup.add` by then is undone at once, newest first and before the scope's other teardowns, and what it registers after that is undone if it ever finishes, never twice. A failure of that late cleanup is reported as a process warning with code AM2515 instead of being dropped.
