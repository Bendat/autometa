---
"@autometa/assertions": minor
---

refactor(errors): `MatcherDefinitionError` (AM5002) and `UnawaitedAssertionError` (AM5001) extend `DiagnosticError` (D-115)

The messages are unchanged. Each has `detail`, the text after the code, and `docs`, its section in the error-code reference. `UnawaitedAssertionError` keeps its `cause` out of enumerable properties, as every `AutomationError` does.
