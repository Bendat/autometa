---
"@autometa/runner": minor
---

Expose `ensure.eventually` and `ensure.soft.eventually` on the steps surface, next to `ensure.soft` and `ensure.all`. They do not depend on the world, so they also work on the world-bound facade and outside a step.
