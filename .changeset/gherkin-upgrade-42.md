---
"@autometa/gherkin": minor
---

Parse with `@cucumber/gherkin` 43 and `@cucumber/messages` 35. A step can now carry both a data table and a doc string, written in either order: `SimpleStep` has `dataTable` and `docString`, the pickle step has `dataTable` and `docString`, and `simpleToAst` fills both on the Cucumber AST step. Comments inside the description of a feature, rule, background, scenario, outline or examples block parse and stay out of the description. `simpleToGherkin` now writes the doc string media type after the opening `"""`.

The two Cucumber packages are ESM-only, so they are bundled into `dist/index.js` and `dist/index.cjs`. `require("@autometa/gherkin")` keeps working on Node releases that cannot `require()` an ES module, and `@cucumber/gherkin` and `@cucumber/messages` no longer need to be installed next to this package at runtime (`@cucumber/messages` stays a dependency because the declarations reference its types).
