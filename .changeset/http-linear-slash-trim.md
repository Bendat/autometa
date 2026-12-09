---
"@autometa/http": patch
---

Trimming the slashes of a route, a base URL or a path no longer uses a regex, which took time quadratic in a long run of `/` in the middle of a value. The result is the same. A run of 100,000 slashes now finishes at once.
