---
"@autometa/http": minor
---

A request guard, internal (`@autometa/http/internal`, not public API), lets a runtime install one function that every client asks
before it hands a request to its transport, after plugins and hooks have set where it goes. A guard throws to
refuse, and the request is not sent or retried. Nothing installs one in an ordinary run; `autometa perf` installs
one so a load reaches only the origins its environment lists.
