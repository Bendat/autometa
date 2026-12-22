---
"@autometa/http": major
---

A request to another origin (scheme, host or port) than the client's base URL no longer carries the client's
credentials: the `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key` headers, token and
signed-URL query parameters, and anything a `mask` names, whether the client, a plugin or an `onSend` hook added them.
Plugins and every other setting are kept, so deriving a client for another host or a signed URL is safe.

To migrate, where a suite points a client at a second service that takes the same credential, add
`keepCredentials: true` (on `HTTP.create`, `with` or `httpClient`, `.keepCredentials()`, or one request's options), or
give that service's headers together with its `baseUrl`.
