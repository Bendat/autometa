---
"@autometa/http": patch
"@autometa/cli": patch
---

Peer dependencies on other Autometa packages are caret ranges (`^1.1.0` rather than an exact version), so a minor
release of `@autometa/suite-tree`, `@autometa/env` or `@autometa/openapi` no longer forces a major release of the
packages that peer on them, and a project can take a newer minor of either side.
