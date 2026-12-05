---
"@autometa/project": minor
---

Adds the synchronous forms hosts that collect tests without waiting need: `featureEntrySync` and `getProjectSync` in `@autometa/project/runtime`, and `loadProjectSync` in the main entry. They run the same code as the asynchronous forms (shared preparation, root planning, file reading and entry assembly; only the glob and the wait differ) and share the in-process project cache. The conformance kit lists the Jest host's known failure for `resolution/support-root`.
