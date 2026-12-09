---
"@autometa/http": patch
---

A request that gets no response now fails with `GET <URL> failed: <reason>` (for example `connect ECONNREFUSED`, `getaddrinfo ENOTFOUND host`, or `the request was aborted`) instead of `Failed to execute HTTP request`. `HTTPTransportError` exposes `method` and `url`, and keeps the original error as `cause`. Secrets are masked as elsewhere in the package, and a URL's userinfo is never shown.
