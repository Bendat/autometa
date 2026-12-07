---
"@autometa/suite-tree": patch
---

Fixtures: a teardown can read the fixtures of its own scope while the scope unwinds (a fixture's `cleanup.add` that reads `app.db`, no longer AM2516), a `cleanup.add` after the scope ended is refused with AM2516 instead of dropped, a fixture's `signal` aborts when its scope ends, and a scope no longer waits forever for a factory that never settles: it waits two seconds, runs the other teardowns, and names the abandoned fixture (AM2515). An AM2517 read is not kept as the fixture's failure, so a later step that names the fixture can read it. A fixture name that is not a plain identifier (`'order-service'`) is AM2511 when the node is declared.
