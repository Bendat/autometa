---
"@autometa/http": minor
---

`parseAs` is a setting on the client: `HTTP.create({ parseAs })`, `http.with({ parseAs })` and the `httpClient(...)` fixture options take `"json" | "text" | "bytes"` (or `null` to clear one the client inherited). It is the same setting as `sharedParseAs(kind)`: every request made from the client, and from a client derived from it, reads its body as that kind whatever its `Content-Type` says, and a request's own `.parseAs(...)` still wins. A server that sends JSON as `text/plain` is now declared once, where the client is made, instead of in a Before hook.
