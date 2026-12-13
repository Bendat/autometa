---
"@autometa/http": major
---

refactor(errors)!: the HTTP errors extend `DiagnosticError` (D-115). A failed expectation is a failure, so it has no code (AM4103 is retired)

Breaking:

- `HTTPBuilderError` (AM4101 to AM4109) extends `DiagnosticError`. Its message and code are unchanged; `detail` is the text after the code, and `docs` is its section in the error-code reference.
- `HttpStepsError` (AM4501 and the others of `@autometa/http/steps`) extends `DiagnosticError`. The message is `AM4501: src/packs/orders.http-steps.ts:9: text` where it was `AM4501 src/packs/orders.http-steps.ts:9: text`. `detail` is the text after the code, with the location, and `location` is unchanged.
- `IntrospectionRefusal` (AM1108) extends `DiagnosticError`: its message is `AM1108: ...` where it was the bare text, and its `name` is `IntrospectionRefusal` where it was `IntrospectionGuardError`.
- `HTTPStatusError`, which `res.expect(...)` throws, is a failure: it has no `code`, and its message starts with the method and the URL (`GET https://... responded 404 (Not Found); expected 200.`) where it began `AM4103: `. `AM4103` is no longer emitted and its section is retired.
- `HTTPError`'s `name` is the string `"HTTPError"`, not the constructor's name, which the ES build renames.
