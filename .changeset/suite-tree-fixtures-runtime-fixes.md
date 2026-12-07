---
"@autometa/suite-tree": patch
---

Fixtures at run time: `AfterAll` and `AfterRun` run once when a host asks for the end of the process's scopes more than once at the same time (Vitest 1.x runs root `afterAll` hooks in parallel). A step, hook or process hook whose step timed out while its fixtures were being prepared no longer starts its handler afterwards. A factory's `signal` is its scope's, not the signal of the step that read the fixture. A step's `cleanup.add` after the scenario ended is AM2516, and a step's cleanup can read the fixtures the step read. A feature that a host runs again in the same module starts with feature-scoped fixtures of its own.
