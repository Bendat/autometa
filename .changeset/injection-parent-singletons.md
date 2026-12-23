---
"@autometa/injection": major
---

Breaking: a resolution that relied on a child's own registrations reaching into a parent's singleton now gets the parent's instance.

A `SINGLETON` registered on a parent container is no longer rebuilt by each child that resolves it: every descendant gets the parent's instance, and only the parent's `dispose()` disposes it (before, disposing a child disposed the copy it had built). The singleton is built in the container that registers it, so its dependencies come from there and from above: an override or a registration made only on a child no longer reaches into a parent's singleton. Register the singleton on the child too when it should use the child's registrations.
