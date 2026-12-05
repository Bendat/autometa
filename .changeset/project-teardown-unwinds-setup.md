---
"@autometa/project": major
---

**Breaking** (D-63): teardown unwinds setup. `Before*` hooks of equal `order` still run root, group, then module, in registration order. `After*` hooks of equal `order` now run the other way round: module, group, then root, and within one node the hook registered last first. A group's `After*` hook can therefore still use what the root's `Before*` hook opened. An explicit `order` still decides first (higher runs first for `After*`), so give the root the highest `order` to get the old sequence back. `featureEntry` now throws a `NoStepsEnvironmentError` (exported from `@autometa/project/runtime`, with `code` `AM2112`, `uri` and `node`; see the error-codes reference) when a feature's node has no steps environment, so a host can fail that feature alone. The conformance kit's `hooks/order` trace shows the reversed teardown and `hooks/teardown-unwinds-setup` is new.
