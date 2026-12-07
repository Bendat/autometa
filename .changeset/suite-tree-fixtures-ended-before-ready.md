---
"@autometa/suite-tree": patch
---

A step or hook whose timeout comes while the fixtures it names are being prepared does not start its handler, and now fails with the new AM2520 instead of returning as if it had run. A `BeforeAll` or `BeforeRun` that ends this way fails every later feature of the process with the same error, instead of being remembered as done. When parallel root `afterAll` hooks ask for the end of the process's scopes together, only the first caller gets a failure: a failing `AfterAll` is reported once, not once per feature.
