---
"@autometa/project": major
---

**Breaking:** the introspection flag and the suite tree's registry are read as shared state, and `INTROSPECTION_STATE_KEY` and `TREE_REGISTRY` are gone.

`@autometa/project` kept one flag on `globalThis` under `Symbol.for("autometa.introspection")` while a project loads in introspection mode, and documented it so that a package that cannot depend on `@autometa/project` could read it. It now keeps it as the shared state `@autometa/project/introspection` (version `1`), read through `sharedState` from `@autometa/errors`:

```ts
import { sharedState } from "@autometa/errors";

const flag = sharedState<unknown>("@autometa/project/introspection", 1, "@autometa/my-package");
const loadingAProject = flag.read() !== undefined;
```

`INTROSPECTION_STATE_KEY` (exported from `@autometa/project`) and `TREE_REGISTRY` (from `@autometa/project/tree`) are removed: a reader that used the key by hand uses `sharedState`, and one that depends on `@autometa/project` keeps using `isIntrospecting()` and `readTreeRegistry()`. The old keys are not read, so a process that mixes `@autometa/project` from before this change with packages from after it does not see the other's state. `readTreeRegistry()` no longer checks that the registry "has a `nodes` Map and a `registrations` array": the suite tree keeps it at a version, and a process whose suite tree keeps another version than this package expects is [AM1021](https://bendat.github.io/autometa/docs/reference/error-codes#am1021) (exit code `3`) from `readTreeRegistry()`, `resetTreeRegistry()`, `isIntrospecting()`, `guardIntrospection()` and the introspection load.
