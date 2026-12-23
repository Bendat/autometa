---
"@autometa/http": patch
---

The query string of a base URL is sent. It was dropped, so `with({ baseUrl: signedUrl })` and `url(signedUrl)` called
the address without its signature. Parameters added with `.param(...)` follow it.
