---
"@autometa/http": patch
---

The fetch and undici transports ask the internal request guard again before each redirect they follow, so a
performance load refuses a hop to an origin its environment does not list. The refusal is thrown as it is, not as
an `HTTPTransportError`. Nothing changes without a load.
