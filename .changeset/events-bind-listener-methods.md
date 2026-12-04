---
"@autometa/events": minor
---

`registerTestListener` now calls every handler (including `onEvent`) with the listener as `this`. Class-based listeners with private fields and instance state work without `@Bind` or manual binding.
