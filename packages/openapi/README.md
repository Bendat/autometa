# @autometa/openapi

Reads an OpenAPI 3.0 or 3.1 spec from a local YAML or JSON file, checks it against the OpenAPI schema, and turns it into one model of operations, parameters, responses and schemas. A 3.0 spec is upgraded to the 3.1 model, so code written against it has one shape. It does not depend on the test runner or on `@autometa/http`.

```bash
pnpm add -D @autometa/openapi
```

```ts
import { loadSpec } from "@autometa/openapi";

const spec = await loadSpec("specs/cafe.yaml");

for (const operation of spec.operations) {
  console.log(operation.id, operation.method, operation.path);
}

spec.operation("getOrder").parameters; // path, query and header parameters, $refs resolved
```

A spec with problems fails with all of them at once, each with its file and line (`AM4401` to `AM4409`).

See the [guide](https://bendat.github.io/autometa/docs/getting-started/openapi) and the [reference](https://bendat.github.io/autometa/docs/reference/openapi).
