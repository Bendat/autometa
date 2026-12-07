---
"@autometa/executor": minor
---

`onHostEnd(handler)` asks for work that has to wait for the end of what the host runs, not the end of one feature: a root-level `afterAll` that every feature registration adds when a handler is waiting, so a Vitest or Jest test file, a Playwright worker's spec file or the standalone run runs it after its last test. The suite tree uses it to end the worker and run scopes of its fixtures.
