---
"@autometa/http": patch
---

An empty response body under a status-class schema (`.returns({ "4xx": ... })`) is now `undefined`, as the type says, not `null`. The transport still reports `null`, and a schema for one status still validates an empty body.
