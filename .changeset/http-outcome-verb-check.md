---
"@autometa/http": major
---

The outcome steps in `@autometa/http/steps` now check that a status agrees with its verb. `my {string} request succeeded with` a status of 400 or above, and `my {string} request failed with` a status below 400, fail with `AM4506` when the step runs, whatever the service answered. A redirect (3xx) is a success. A class is judged by its class, so `succeeded with "4xx"` is refused and `failed with "4xx"` is accepted. Documents the six outcome steps in one pack, the verb rule, `keyword`, `query`, `headers`, `withoutHeaders`, `returns` and `operation:` in the mapped steps guide, and a "Coming from Karate" section.

**Breaking change in `@autometa/http` (`AM4506`).** Before this change the verb was ignored when a status was given: `my "Place Order" request succeeded with "Conflict"` passed on a 409. It now fails with `AM4506`, and the message names the verb that fits. Fix the step, for example to `my "Place Order" request failed with "Conflict"`. No outcome step is removed: `httpOutcomeSteps` keeps all six.
