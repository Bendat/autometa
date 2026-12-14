---
"@autometa/http": minor
"@autometa/openapi": minor
---

The HTTP `QUERY` method (the safe, idempotent method that carries a request body) is supported. `@autometa/http` adds `"QUERY"` to `HTTPMethod` and a `.query()` verb with the typing, schemas, hooks, retries, ledger records and failure output of the other verbs; the technical steps accept `When I QUERY /path` with the request body steps, and mapped steps accept `request: "QUERY /path"`. `@autometa/openapi` reads OpenAPI 3.2 documents and their `query` operations: they are matched by method and path, generated, and counted by `autometa coverage openapi`. OpenAPI 3.0 and 3.1 specs are read as before, and versions after 3.2 still stop with `AM4403`.
