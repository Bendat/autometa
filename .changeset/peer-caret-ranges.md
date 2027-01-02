---
"@autometa/http": patch
"@autometa/cli": patch
---

Peer dependencies on `@autometa/env` and `@autometa/openapi` are caret ranges (`^1.0.0`, not an exact
version), so a minor release of either no longer forces a major release of the packages that peer on
them, and a project can take a newer minor of either side.
