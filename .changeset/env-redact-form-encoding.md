---
"@autometa/env": patch
---

A secret is now also masked in the forms a query string writes: `URLSearchParams` (a space as `+`, `~` and `!'()*` escaped) and a strict encoder's, as well as `encodeURIComponent`'s. Before, a password with a space or one of `!~()'` showed unmasked in a URL.
