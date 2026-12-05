---
"@autometa/executor": major
---

**Breaking** (D-63): hooks of equal `order` and equal scope depth break the tie by registration order for `Before*` hooks and by the reverse of it for `After*` hooks (`AfterStep`, `AfterScenario`, `AfterScenarioOutline`, `AfterRule`, `AfterFeature`), so teardown unwinds setup under the standalone runtime, Vitest, Jest and Playwright. An explicit `order` is unchanged: lower first for `Before*`, higher first for `After*`. To keep the old sequence, give the hooks explicit `order` values.
