---
"@autometa/http": minor
---

An inline `body` function in a `defineHttpSteps` action is now typed from the anchor's world: `body: ({ args, app }) => ...` gets `args` and `app` without an annotation, as `call`, `path`, `query` and `headers` already did, and a wrong property on `app` is an error. `ActionDef.body` was `unknown | ((ctx) => unknown)`, which TypeScript reduces to `unknown`, so no parameter type reached the function. It is now `BodyTemplate | ((ctx) => unknown)`, where `BodyTemplate` (exported) is a string, number, boolean, `null`, array or object.
