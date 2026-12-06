---
"@autometa/project": patch
---

The preflight no longer stops a run with AM1109 when a step file calls a hook or step function through an import cycle that only Autometa's loader breaks. jiti runs every import of a file before the file's own code, while ts-jest runs them where they are written, so a `step-definitions.ts` that ends with `import "./steps"` works in Jest and threw `AfterScenario is not a function` in the preflight. That case is now AM1110, a warning, and the run goes ahead.
