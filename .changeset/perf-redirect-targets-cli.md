---
"@autometa/cli": patch
---

A load no longer follows a redirect to an origin `perf.targets` does not list. Every hop of a request made with
`fetch` or an Autometa HTTP client is checked before it is sent; a refused one stops the load (AM3601), naming the
listed origin the request started from and the unlisted one. `node:http`, `node:https` and other clients that open
sockets themselves are not checked.
