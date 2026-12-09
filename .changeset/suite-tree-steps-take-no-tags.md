---
"@autometa/suite-tree": major
---

**Breaking change (D-98).** A step takes no `tags`. `StepOptions` is `{ timeout }`, so `Given("...", { tags }, ...)` is a type error, and registering a step with a `tags` option from JavaScript throws `AM2502` with the message "Steps don't take tags. Put the step on the group or module it belongs to, or use a hook with `tags`." Before, a step's `tags` was recorded and never applied. Move a step onto the group or module whose features use it, or write a hook with `tags`. Hook `tags` are unchanged.
