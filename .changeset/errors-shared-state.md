---
"@autometa/errors": minor
---

New `sharedState(name, version, owner)`, the one way Autometa's packages keep state that every copy of a package, and the packages that read it, share, and AM1021.

State that has to be one per process (the suite tree's registry, the event bus, the executor's step scope, and so on) used to sit on `globalThis` under keys in three styles. It is now one entry of one table, `globalThis[Symbol.for("@autometa/seams")]`, beside the version of its shape and the package that keeps it. The handle has `read()`, `getOrCreate(create)`, `set(value)` and `clear()`.

```ts
import { sharedState } from "@autometa/errors";

const registry = sharedState<Registry>("@autometa/suite-tree/registry", 1, "@autometa/suite-tree");
registry.getOrCreate(() => ({ nodes: new Map(), registrations: [] }));
```

When two packages in one process disagree about the version of a state (releases that were not published together), the call that finds out throws [AM1021](https://bendat.github.io/autometa/docs/reference/error-codes#am1021), a `DiagnosticError` with exit code `3`, names the state, both packages and both versions, and says to run `pnpm why`. The state that was there is left as it was. `autometa verify` prints it as one line.

For Autometa's own packages: it is marked `@internal`, and a suite or a host does not use it. The page "State shared between copies of a package" under Architecture has the table of states and the rule for raising a version.
