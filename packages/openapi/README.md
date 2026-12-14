# @autometa/openapi

Reads an OpenAPI 3.0, 3.1 or 3.2 spec from a local YAML or JSON file, checks it against the OpenAPI schema, and turns it into one model of operations, parameters, responses and schemas. A 3.0 spec is upgraded to the 3.1 model, so code written against it has one shape; a 3.2 spec is read as it is, with its `query` operations. It does not depend on the test runner or on `@autometa/http`.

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

## Matching a call and measuring coverage

A loaded spec names the operation a call belongs to, and `computeCoverage` measures the spec against the calls a run recorded. `autometa coverage openapi` does this from a run's `run.ndjson`.

```ts
import { writeFile } from "node:fs/promises";

import { computeCoverage, loadSpec, renderCoverageMarkdown } from "@autometa/openapi";
import { readExchanges } from "@autometa/openapi/runner";

const spec = await loadSpec("specs/cafe.yaml", { name: "cafe" });

spec.match("GET", "/orders/42"); // { operationId: "getOrder", template: "/orders/{orderId}", ambiguous: false }

// The exchange records of a run, each with the scenario that made it.
const observations = await readExchanges("reports/run.ndjson");
const report = computeCoverage(spec, observations);
report.measures.operations; // { covered: 3, total: 4, percent: 75 }
await writeFile("reports/cafe.coverage.md", renderCoverageMarkdown(report));
```

Give the spec to an `@autometa/http` client (`HTTP.create({ spec })`) and its ledger records the operation of every call. Then:

```bash
pnpm exec autometa run --format messages:reports/run.ndjson
pnpm exec autometa coverage openapi --messages reports/run.ndjson --threshold operations=80
```

See [API coverage](https://bendat.github.io/autometa/docs/how-to/http-and-apis/openapi-coverage).

A spec with problems fails with all of them at once, each with its file and line (`AM4401` to `AM4409`).

See the [guide](https://bendat.github.io/autometa/docs/how-to/http-and-apis/openapi) and the [reference](https://bendat.github.io/autometa/docs/reference/api/openapi).
