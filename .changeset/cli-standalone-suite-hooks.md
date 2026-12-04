---
"@autometa/cli": patch
---

The standalone runtime (`autometa run --standalone`) now runs `beforeAll` and `afterAll` around the tests of their suite, and only when a test beneath the suite runs, like Vitest, Jest and Playwright. They used to run immediately when the feature was registered, so `feature.started` and `feature.completed` fired back to back before any scenario, and feature-level and rule-level persistent scope hooks ran before the scenarios they belong to. The runtime also waits for the events of a feature where every scenario is skipped before it starts the run, one feature at a time in registration order. If reporting a feature at that point throws, the run continues and a warning with the code `AUTOMETA_COLLECTION_REPORT_FAILED` names the feature and its file.
