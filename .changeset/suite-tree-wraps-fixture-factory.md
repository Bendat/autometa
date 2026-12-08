---
"@autometa/suite-tree": patch
---

Fixture dependencies are found from the words in a factory's text; an internal seam now lets `@autometa/http/runner`, which wraps the factory a user wrote, name that function too, so the fixtures it reads are ready before a step starts instead of failing with AM2517. Nothing changes for a project's own fixtures.
