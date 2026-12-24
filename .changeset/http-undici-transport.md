---
"@autometa/http": minor
"@autometa/autometa": minor
---

`@autometa/http/undici` (and `@autometa/autometa/http/undici`): `createUndiciTransport`, an `HTTPTransport` over
undici's `request()` on keep-alive connections. It is the fetch transport with undici underneath, so redirects, masking,
the ledger and transport errors behave the same, at about a third of the CPU a request. `undici` is an optional peer
dependency.
