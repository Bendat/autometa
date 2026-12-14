---
"@autometa/suite-tree": major
"@autometa/autometa": major
---

`current()` is refused while a fixture's factory runs (AM2502), in the factory or in a helper it calls. It returned the world of whichever step read the fixture first, so a worker-scoped fixture could keep a scenario's fixture, register its cleanup on that scenario and take that step's `signal`, and a fixture could read past its own layer. **Breaking:** a factory that called `current()`, or a helper that does, now throws: use the world the factory is handed and pass it on (`db: (world) => openDb(world)`). A state handle (`cafe.state.order.get()`, a pack's handle) called in the factory of a worker, run or feature fixture is AM2510, as the factory's own `state` is; it read the running scenario's state. A method of a fixture's value that a step calls later is not affected.
