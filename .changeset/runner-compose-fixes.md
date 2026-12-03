---
"@autometa/runner": patch
---

Fix `App.compositionRoot(...)` returning an app registered earlier in an `extendApp` chain (for example by a base `.app(...)`) instead of its own app. `extendWorld(...)` and `extendApp(...)` now preserve the ensure facets configured through `assertionPlugins(...)` / `assertions(...)`, both in types and at runtime, so `.assertionPlugins()` no longer has to be re-applied last.
