---
"@autometa/testrail-cucumber": patch
---

Update to `@cucumber/gherkin` 43, `@cucumber/messages` 35 and `@cucumber/gherkin-utils` 13. These packages are ESM-only, so they are bundled into the library and the `testrail-cucumber` bin, which keeps the CommonJS entry points loadable on Node releases that cannot `require()` an ES module.
