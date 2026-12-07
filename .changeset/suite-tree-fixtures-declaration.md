---
"@autometa/suite-tree": minor
"@autometa/core": minor
---

Fixtures for the suite tree, declaration and resolution (slice 3, first part). A node declares `fixtures({ fixture, override, layers }) { return {...} }`; a plain factory is scenario-scoped, `fixture(factory, { scope })` names `run`, `worker`, `feature` or `scenario`, `override(factory)` keeps the inherited scope and may widen it with `{ scope }` (narrowing is a compile error), and `layers({...}, {...})` (up to four) lets a fixture read the ones in the layers above it. A fixture reads only fixtures of its own scope or a wider one: a type error where the types can see it, and AM2513 when it is read. Creation is lazy, one instance per scope, with teardown in reverse order through `cleanup.add` on the factory's world. `fixture`, `override` and `packageFixture` are exported from `@autometa/core`. New error codes AM2511 to AM2517. A feature that runs under a node that declares fixtures still stops with AM2501 until the runtime change of this slice lands, and BeforeRun, AfterRun, BeforeAll and AfterAll still stop with AM2505.
