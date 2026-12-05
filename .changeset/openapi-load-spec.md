---
"@autometa/openapi": minor
---

feat(openapi): new package that reads an OpenAPI spec

- `loadSpec(path)` reads a local OpenAPI 3.0 or 3.1 spec (YAML or JSON), bundles local `$ref` files into one document, validates it against the official OpenAPI schemas, and upgrades 3.0 to the 3.1 model.
- The returned `SpecHandle` lists operations, parameters, request bodies, responses and component schemas, and finds an operation by id.
- Every finding carries a code (AM4401 to AM4409, AM4414) and the file, line and column it came from.
