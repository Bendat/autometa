---
"@autometa/executor": minor
---

Deprecate the `@failing` and `@fails` mode tags, which report a failing scenario as passed. Behaviour is unchanged. The first use of each tag in a run now emits one Node `DeprecationWarning` (code `AUTOMETA_DEPRECATED_TAG_FAILING` or `AUTOMETA_DEPRECATED_TAG_FAILS`) naming the feature file, feature and scenario, and saying the tag will be removed in a future major release. Replace known failures with an ordinary tag excluded through `test.tagFilter` (for example `not @known-failure`), or a `Pending(...)` step. `resolveModeFromTags` takes an optional third `origin` argument used only to name the first use in the warning; the new `ModeTagOrigin` type is exported.
