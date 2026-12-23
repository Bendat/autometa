---
"@autometa/suite-tree": major
"@autometa/autometa": major
"@autometa/http": major
---

A `run` fixture's value is data (D-155). It is made once for the whole run and handed to everything that reads it, in every worker, so it holds strings, numbers, booleans, `bigint`, `null`, `undefined`, `Date`, `Uint8Array`, arrays and plain objects, and nothing else. What a copy to a worker would drop or change is refused too, with one worker as with several: a non-enumerable property, an object with no prototype, a `Proxy`, a `Date` or bytes that are not extensible, and bytes that do not own their whole buffer. When the factory finishes, one walk over the value refuses the first member that is not data, with the new error `AM2535`, which names the path (`cafe.client is a CafeClient (a class instance)`) and says to share the data and build the live object in a `worker` fixture. A run fixture that fails the check fails every read, and what its factory opened with `cleanup.add` is still closed. The value that passes is deeply frozen: a write to it throws JavaScript's own `TypeError`.

**Breaking.** A `run` fixture that returns a client, a connection, a `Map` or anything else with a prototype of its own now fails with `AM2535`. Return what a worker needs to build it (an address, a token, ids) and build it in a `{ scope: "worker" }` fixture from the run fixture's value: `client: fixture(({ app }) => new CafeClient(app.cafe.url), { scope: "worker" })`. What only the run's teardown needs stays in the factory and ends with `cleanup.add(...)`.

`fixture`, `override` and `packageFixture` with `scope: "run"` check the factory's result with the new type `RunData<T>` (exported from `@autometa/suite-tree` and `@autometa/autometa`): a function member, a class with methods, a `Map`, a `Set`, a promise or a symbol in the value is a compile error at the factory, and the value is read-only wherever it is read. The general signatures of the three take `Exclude<Scope, "run">`, exported as `NotRunScope`, so a `scope` held in a variable of the type `Scope` no longer fits them: write `"run"` where it is meant. A class with fields and no methods looks like a plain object to the compiler, so only the run-time check catches it.

`@autometa/http`: `httpClient(options, { scope })` no longer takes `scope: "run"` in its types: a client is a live object, so it cannot be a run fixture's value. Use `worker`, or build the client in a `worker` fixture from run data.
