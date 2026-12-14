---
title: "OpenAPI specs (@autometa/openapi)"
sidebar_label: "OpenAPI"
description: "Load, check and generate code from an OpenAPI spec."
slug: /reference/api/openapi
---

# OpenAPI specs (`@autometa/openapi`)

`@autometa/openapi` reads an OpenAPI spec from a local file, checks it against the OpenAPI schema, and turns it into one model of operations, parameters, responses and schemas. It has no dependency on the test runner or on `@autometa/http`, so a script, a lint step or a code generator can use it alone. For a walkthrough with a sample API see [Read an OpenAPI spec](../../how-to/http-and-apis/openapi.md).

```bash
pnpm add -D @autometa/openapi
```

| Reads | Does not read yet |
| --- | --- |
| OpenAPI 3.0.x and 3.1.x, as YAML or JSON, from a local file | Swagger 2.0, OpenAPI 3.2, a spec fetched from a URL, remote `$ref`s |

## Loading a spec

### `loadSpec(source, options?)`

```ts
import { loadSpec } from "@autometa/autometa/openapi";

const spec = await loadSpec("specs/cafe.yaml", { name: "cafe-api", validate: "error" });
```

Reads `source` and every local file it refers to, and returns a promise of a [spec handle](#the-spec-handle). It throws a `SpecError` when the spec cannot be used: see [When loading fails](#when-loading-fails).

| Option | Default | Meaning |
| --- | --- | --- |
| `name` | the file name without its extension | The name the spec goes by in messages and in generated code. |
| `cwd` | `process.cwd()` | The folder a relative `source` is read from, and the folder paths in messages and `spec.source` are shown relative to. |
| `validate` | `"error"` | `"warn"` keeps schema, reference and quality findings (`AM4404` to `AM4409`) as warnings in `spec.diagnostics` and loads the spec anyway. For specs your team does not own. A file that cannot be read or parsed, and a version that is not supported, still stop the load. |

`loadSpec` reads files with Node's file system and returns a promise, because the reference bundler is asynchronous. A spec is read once, at plan time, before any scenario runs.

### What loading does

1. **Reads** the file. JSON is read as YAML, which accepts it. A syntax error is `AM4402` with the line.
2. **Bundles** the files it refers to into one document, with [`@scalar/json-magic`](https://github.com/scalar/scalar/tree/main/packages/json-magic), a maintained reference bundler that Autometa wraps. Internal references (`#/components/schemas/Order`) stay as they are, so circular schemas keep working and an error can name the schema. A reference to another file is copied once and moved into the matching `components` section, named after the reference (`./schemas/order.yaml#/Event` becomes `Event`, a whole file `./schemas/money.yaml` becomes `money`, and a name already taken gets a number). When `components.schemas.Order` is itself `$ref: ./schemas/order.yaml`, the content becomes `Order`. A path item that is a reference to another file is inlined, with what sits beside the `$ref` taking precedence, so it is checked and upgraded like any other; `location` still names the file and line. What a reference is comes from where it sits in the OpenAPI grammar (a header called `schema` is a header, a schema called `callbacks` is a schema), so a reference to another file goes to the right `components` section (`schemas`, `parameters`, `responses`, `requestBodies`, `headers`, `examples`, `links`, `callbacks` or `securitySchemes`) wherever it is written, including inside `examples` maps. Literal values (a Link Object's `requestBody`, example values, `enum`, `x-*`) are never read as references. A mapping value in `discriminator.mapping` that is a reference (`./types.json#/Cat`) moves with the `oneOf` entries it names; a file only a mapping names is read too, and a file that cannot be read stops the load (`AM4401`, `AM4402`), also with `validate: "warn"`. A component name is made from the reference and keeps only letters, digits, `.`, `_` and `-`. A `$anchor` reference (`#thing`) is found by its anchor in the file it is written in (two files may each declare `thing`), in a schema position only; when the reference is in a schema taken from another file, the schema that declares the anchor is moved into `components.schemas` with it, even if nothing else refers to it, so it is never left behind in a file that is dropped. A `$ref` or a `discriminator.mapping` value may also name an anchor in another file (`./cat.yaml#cat`), and that file may be a schema or a whole OpenAPI document; see [anchors across files](#anchors-across-files). `x-*` entries, examples, defaults and enum values are data: a `$ref` inside one is never followed. Relative paths in a referenced file are relative to that file. Remote references (`https://`) are never fetched (`AM4406`). References may point anywhere the process can read, so load only specs you trust.
3. **Checks** the document against the OpenAPI Initiative's JSON Schema for its version, and checks references, `operationId`s and path parameters. Every problem is collected, with its file and line.
4. **Upgrades** the document to OpenAPI 3.1 ([the rules](#how-30-becomes-31)). A 3.1 document is copied unchanged.
5. **Reads the model**: operations, parameters, request bodies, responses and component schemas.

### Anchors across files

A `$anchor` names a schema without a path, and `#cat` names it. Autometa reads `#cat` in the file it is written in, so two files may each declare an anchor called `cat`. After loading, every anchor reference is the pointer of the schema it names (`#/components/schemas/Cat`), so the generated types and schemas follow it like any other reference.

An anchor is declared by a schema, and only there: an `$anchor` inside an example, a `default`, an `enum` or an `x-*` entry is data, and declares nothing.

**A mapping that names an anchor beside it.** The root refers to one schema of a file, and that schema's `discriminator.mapping` names a sibling by its anchor:

```yaml
# openapi.yaml
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          description: The pets.
          content:
            application/json:
              schema: { $ref: ./types.yaml#/$defs/Use }
```

```yaml
# types.yaml
$defs:
  Use:
    oneOf:
      - { $ref: "#cat" }
    discriminator:
      propertyName: kind
      mapping: { cat: "#cat" }
  Cat:
    $anchor: cat
    type: object
    required: [kind]
    properties:
      kind: { type: string }
```

Only `Use` is referred to by a pointer, but `Cat` comes along. `types.yaml` is not kept in the loaded document, so `Cat` is moved into `components.schemas` under the name it has in the file, and both `#cat` entries become `#/components/schemas/Cat`:

```yaml
components:
  schemas:
    Use:
      oneOf:
        - { $ref: "#/components/schemas/Cat" }
      discriminator:
        propertyName: kind
        mapping: { cat: "#/components/schemas/Cat" }
    Cat:
      $anchor: cat
      type: object
      required: [kind]
      properties:
        kind: { type: string }
```

**An anchor in another file.** A mapping value or a `$ref` may name the anchor of a schema in another file, written `<file>#<anchor>`:

```yaml
# openapi.yaml
components:
  schemas:
    Pet:
      oneOf:
        - { $ref: ./models.yaml#cat }
        - { $ref: ./models.yaml#dog }
      discriminator:
        propertyName: kind
        mapping:
          cat: ./models.yaml#cat
          dog: ./models.yaml#dog
```

The other file may be a schema file, or a whole OpenAPI document that declares the schemas under `components.schemas`:

```yaml
# models.yaml
openapi: 3.1.0
info: { title: Models, version: "1" }
paths: {}
components:
  schemas:
    Cat: { $anchor: cat, type: object, properties: { kind: { type: string } } }
    Dog: { $anchor: dog, type: object, properties: { kind: { type: string } } }
```

`Cat` and `Dog` are moved into `components.schemas` under those names, and the references become `#/components/schemas/Cat` and `#/components/schemas/Dog`. In a schema file, the anchor may be on a nested schema (`properties.inner`); the schema that declares it is moved, and named after where it sits (`inner`).

An anchor the file does not declare, or declares in a place that is not a schema, is [`AM4405`](../technical/error-codes.md#am4405), with the line of the reference. So is a `$ref` to an anchor in another file from a place that is not a schema (a response, a parameter): an anchor names a schema, so use a JSON pointer there.

### How 3.0 becomes 3.1

OpenAPI 3.1 uses JSON Schema 2020-12, and 3.0 uses an older dialect. After loading, every schema is 2020-12, so there is one shape to read.

| In 3.0 | After loading |
| --- | --- |
| `type: string`, `nullable: true` | `type: [string, "null"]` |
| `nullable: true` with an `enum` | `type` gains `"null"`, and the `enum` gains `null` if it lacks it |
| `nullable: false` | removed |
| `nullable: true` with no `type`: a `$ref`, or `allOf`, `oneOf` or `anyOf` | `anyOf: [<the schema>, { type: "null" }]` |
| `minimum: 0`, `exclusiveMinimum: true` | `exclusiveMinimum: 0` (the same for `maximum`) |
| `exclusiveMinimum: false` | removed |
| `example: x` in a schema | `examples: [x]` |
| `openapi: 3.0.3` | `openapi: 3.1.0` (`spec.declaredVersion` keeps `3.0.3`) |

OpenAPI 3.0.3 says `nullable` has no effect without a `type`. Autometa reads `nullable: true` next to a `$ref` or `allOf` as "or null", because that is what a spec that writes it means; reading it as nothing would reject responses the author meant to allow. Examples, defaults and `enum` values are data: a key named `nullable` or `$ref` inside one is left alone.

## The spec handle

`loadSpec` and `createSpec` return a `SpecHandle`.

| Member | Meaning |
| --- | --- |
| `name`, `source` | The name, and the path it was read from. |
| `hash` | `sha256:` and the hex digest of the bundled document, before the upgrade. A change to the spec or to any file it refers to changes it, so a report can name the exact spec it measured. |
| `declaredVersion` | The `openapi` value the file declared. |
| `document` | The normalised 3.1 document, with every `$ref` inside it. |
| `info`, `servers` | Title, version and description; the server URLs. |
| `operations` | Every operation, in the order the spec lists them. |
| `schemas` | The schemas under `components.schemas`. |
| `ids` | Every `operationId` as a constant: `spec.ids.createOrder`. |
| `diagnostics` | Warnings found while loading. |
| `operation(id)` | One operation. An unknown id throws `AM4414` with the nearest ids. |
| `match(method, path)` | The operation a call belongs to: `{ operationId, template, ambiguous }`, or `undefined` when the spec has no such operation. See [Matching a call](#matching-a-call). |

### Matching a call

`spec.match("GET", "/v1/orders/42")` takes a method and a path **relative to the client's base URL** and names the operation. [`HTTP.create({ spec })`](./http-client.md#the-exchange-ledger) calls it for every exchange, so a loaded spec is given to a client as it is:

```ts
const spec = await loadSpec("specs/cafe.yaml", { name: "cafe" });

spec.match("GET", "/v1/orders/42");
// { operationId: "getOrder", template: "/v1/orders/{orderId}", ambiguous: false }
spec.match("GET", "/v1/orders/recent");
// { operationId: "listRecentOrders", template: "/v1/orders/recent", ambiguous: false }
spec.match("DELETE", "/v1/orders/42");
// undefined: the spec documents no such operation
```

- **Concrete paths first.** `/v1/orders/recent` wins over `/v1/orders/{orderId}`, as OpenAPI says. That is not ambiguous.
- **Then the template with the fewest parameter segments**, then the one with the longest literal prefix. If more than one template fitted and this tie-break chose, `ambiguous` is `true`, so a spec author can see that two templates overlap (`/{area}/{id}` and `/orders/{id}`).
- **A segment may mix text and a parameter** (`/files/{name}.json`); a parameter matches one or more characters and never a `/`. Percent-encoding in the request path is decoded before comparing.
- **The first server's path** (`https://api.example.test/v2` or `/v2`) is dropped when the request path starts with it. A server URL with a variable in it is not used.
- A query string, a fragment and doubled or trailing slashes are ignored.

`createMatcher(operations, servers)` builds the same function from a list of operations, for a tool that has no handle.

### Coverage

`computeCoverage(spec, observations)` measures a spec against the exchange records a run wrote, and `renderCoverageMarkdown(report)` turns the result into Markdown. They are pure functions; `autometa coverage openapi` reads the run streams and calls them. See [API coverage from an OpenAPI spec](../../how-to/http-and-apis/openapi-coverage.md).

### Operations

```ts
interface SpecOperation {
  id: string;            // the operationId, or a derived one
  derivedId: boolean;    // true when the spec had no operationId
  method: string;        // "GET", "POST"
  path: string;          // the template, "/orders/{orderId}"
  summary?: string;
  description?: string;
  tags: readonly string[];
  deprecated: boolean;
  parameters: readonly SpecParameter[];
  requestBody?: SpecRequestBody;
  responses: readonly SpecResponse[];
  pointer: string;       // "#/paths/~1orders/post"
  location?: { file: string; line: number; column: number };
}
```

- **Parameters** are the path item's and the operation's together. An operation's own parameter replaces a path-level one with the same name and location. A `$ref` parameter is resolved, and a `description` beside the `$ref` (OpenAPI 3.1) replaces the target's for that operation; the same holds for request bodies and responses. Each has `name`, `in` (`path`, `query`, `header` or `cookie`), `required` (always true for a path parameter), `deprecated`, `description` and `schema`.
- **Request body and responses** carry their `content`, one entry per media type, each with the schema it declares. A `$ref` body or response is resolved. Response `status` is `"200"`, a lower-case class (`"4xx"`) or `"default"`.
- **A schema** is `{ schema, pointer }`: the schema as written, with its `$ref`s, and where it lives. A schema that is only a `$ref` points at its target (`#/components/schemas/Order`); an inline schema points at the place it is written (`#/paths/~1orders/post/requestBody/content/application~1json/schema`).
- **`location`** is the file, line and column of the operation, in whichever file it was written, when the spec was read from a file.
- **A missing `operationId`** is derived from the method and path: `post /v1/admin/cities/contract-repairs` is `postV1AdminCitiesContractRepairs`, and a path parameter reads as `By` plus its name (`get /orders/{orderId}` is `getOrdersByOrderId`). A clash gets a number (`getAB`, `getAB2`). Each derived id is an `AM4408` warning, because it changes when the path does. Give the operation an `operationId` to keep the name stable.

### `createSpec(input)`

Builds a handle from a document that is already normalised (OpenAPI 3.1, every `$ref` inside it), with no file reading or checking. Code generated from a spec uses it to rebuild the handle; you rarely call it yourself.

```ts
import { createSpec } from "@autometa/autometa/openapi";

const spec = createSpec({ name: "cafe", source: "specs/cafe.yaml", hash: "sha256:…", declaredVersion: "3.0.3", document });
```

## Checking values with a schema

`schemaFor(spec, pointer)` makes a schema out of any schema in the spec. It checks a value against the spec's own JSON Schema (draft 2020-12), so what the spec says is what is checked, with no translation in between. It is a [Standard Schema](https://standardschema.dev) and a Standard JSON Schema at once, so any library that takes one can use it, and a project needs no schema library of its own.

```ts
import { loadSpec, schemaFor } from "@autometa/autometa/openapi";

const spec = await loadSpec("specs/cafe.yaml");
const order = schemaFor(spec, "#/components/schemas/Order");

const result = order["~standard"].validate(value);
if (result.issues) {
  for (const issue of result.issues) console.log(issue.path?.join("."), issue.message);
}
```

- **Issues** are plain: `expected integer, got string`, `missing required property "currency"`, `must be one of: "placed", "preparing"`, `unexpected property "extra"`. `path` runs from the value down to the problem, with numbers for array indexes (`["lines", 0, "quantity"]`). Each issue also carries the Ajv `keyword` and the `schemaPath` of the rule that failed.
- **A `oneOf` or `anyOf`** that nothing matches gives one issue, `does not match any of the allowed shapes`, not one per alternative.
- **`["~standard"].jsonSchema.input(...)` and `.output(...)`** give the schema as a standalone JSON Schema: every local schema it reaches moves into `$defs` (`#/components/schemas/X` becomes `#/$defs/X`, keeping any pointer below it, and a schema elsewhere in the document, such as a parameter's, is named `ref:` plus its pointer), and `$schema` is draft 2020-12. Only `target: "draft-2020-12"` is supported; any other target throws [`AM4413`](../technical/error-codes.md#am4413).
- **Compiling** happens on the first check, once per schema and spec, so importing a spec costs nothing until a value is checked.

## Generating code

`@autometa/openapi/generate` turns a loaded spec into TypeScript you commit. It is a separate entry point, so a project that only reads specs does not load the generator.

```ts
import { loadSpec } from "@autometa/autometa/openapi";
import { checkGenerated, generateOpenapi, writeGenerated } from "@autometa/openapi/generate";

const files = generateOpenapi(await loadSpec("specs/cafe.yaml"));  // [{ path, content }], nothing written yet
writeGenerated(files, "src/generated/openapi/cafe");         // { written, unchanged, removed }
checkGenerated(files, "src/generated/openapi/cafe");         // { missing, changed, stale, clean }
```

| Function | What it does |
| --- | --- |
| `generateOpenapi(spec, { root?, command? })` | Returns the four files as text. `root` is the folder paths in comments are shown relative to (default: the current folder); `command` is what the header tells a reader to run to regenerate. Throws [`AM4413`](../technical/error-codes.md#am4413) for a spec on another JSON Schema dialect. |
| `writeGenerated(files, dir)` | Writes the files that are new or changed, and deletes generated files the spec no longer produces. Files that do not start with the `@generated by autometa` line are never touched: one that has the name of a file to write throws a `SpecError` (`AM4415`) and nothing is written. |
| `checkGenerated(files, dir)` | Compares with the folder and writes nothing. `clean` is true when nothing is missing, changed or left over. |
| `driftDiagnostics(drift, dir)` | One [`AM4410`](../technical/error-codes.md#am4410) finding per file that differs, for a command to print and then exit with 1. |

### The files

| File | Holds |
| --- | --- |
| `spec.ts` | The bundled spec as a constant, rebuilt into a handle with `createSpec` (`cafeSpec`), with `cafeSpec.ids` typed as literals, and a typed table of the operations (`cafeOperations`: method, path, tags, deprecated, statuses). |
| `types.ts` | A type for every component schema, and for every operation's parameters, request body and responses. |
| `schemas.ts` | A `schemaFor` schema for each component, request body and response, typed with the matching type. |
| `index.ts` | Re-exports the types, the schemas as `schemas`, and the spec. |

Every file starts with `// @generated by autometa from specs/cafe.yaml (sha256 788189e882ba). Do not edit.`. The hash is the first 12 digits of the spec's hash, so the header says which spec the code came from.

**Names.**

- A component schema is named after its key in PascalCase (`order-line` is `OrderLine`).
- An operation's types are named after its `operationId`: `GetOrderPathParams`, `GetOrderQueryParams`, `GetOrderHeaderParams` and `GetOrderCookieParams` (only for the locations it uses), `CreateOrderRequest` for the body, `GetOrderResponse200`, `CreateOrderResponse4xx` and `CancelOrderResponseDefault` for each response that has a body, and `GetOrderResponse` for the union of its 2xx responses.
- When a body or response is a component that already has the name the operation would give it (a component `CreateOrderRequest` for the operation `createOrder`), no second type is written.
- A name that is taken gets a number (`Book`, `Book2`). A name the language or the generated files use (`Error`, `Record`, `Date`, `Types` and a few others) gets `Type` added, so a component `Error` is `ErrorType`.

**Types.**

| Schema | TypeScript |
| --- | --- |
| `type: string`, `number`, `integer`, `boolean`, `null` | `string`, `number`, `number`, `boolean`, `null` |
| a type list such as `[string, "null"]` | `string \| null` |
| `enum`, `const` | a union of literals, a literal |
| `properties` with `required` | an object type; a property not in `required` is optional (`?`) |
| `additionalProperties` a schema, with no properties | `Record<string, T>` |
| `additionalProperties: true` beside properties | adds `[key: string]: unknown` |
| `items` | `T[]` |
| `prefixItems` | a tuple: `minItems` says how many positions are required, the rest are optional (`[string, number?]`); `items` types what follows, and no `items` leaves it open (`...unknown[]`); `items: false` or a `maxItems` that is reached ends it |
| `oneOf`, `anyOf` | a union |
| `allOf` | an intersection |
| `$ref` to a component | that component's type name |
| `$ref` with constraints beside it (OpenAPI 3.1) | the type name intersected with the type the siblings describe (`Base & { tag: string }`); `description` and other annotations change nothing |
| a schema with no `type` and nothing else | `unknown` (`false` is `never`) |

Descriptions become comments, and `deprecated: true` becomes `@deprecated`. `readOnly`, `writeOnly`, `format`, string and number limits and `patternProperties` do not change a type; the schemas in `schemas.ts` still check them. A request body or response with several media types is typed by its JSON one, or the first that has a schema.

**Not generated yet.** The generated `operations.ts` (one class per tag, with `.route().operation().returns()` chains) waits for the HTTP client's operation support. Nothing here depends on it, and nothing generated today has to change when it arrives.

### Running it from code

`runGenerateOpenapi` in `@autometa/openapi/runner` does what [`autometa generate openapi`](../technical/cli.md#autometa-generate-openapi) does, without the config or the command line. It takes the project root and the `openapi.specs` section as plain values:

```ts
import { formatRunDiagnostics, runGenerateOpenapi } from "@autometa/openapi/runner";

const result = await runGenerateOpenapi({
  root: process.cwd(),
  specs: { cafe: { source: "specs/cafe.yaml" } },
  check: true, // omit to write the files
});

console.log(result.lines.join("\n"));                              // cafe: src/generated/openapi/cafe is up to date
console.error(formatRunDiagnostics(result, process.cwd()).join("\n")); // warnings, and the AM4410 findings
process.exitCode = result.exitCode;                                // 0, or 1 when --check found drift
```

| Option | Meaning |
| --- | --- |
| `root` | The project root. Sources and `src/generated/openapi/<name>` are relative to it. |
| `specs` | The `openapi.specs` section: `{ [name]: { source, validate? } }`. |
| `only` | Only these names. An unknown one throws [`AM4411`](../technical/error-codes.md#am4411), as does an empty `specs`. |
| `check` | Compare, write nothing. |

The result has `exitCode`, `reports` (one per spec: `name`, `source`, `dir`, `written`, `unchanged`, `removed`, and `drift` when checking), `warnings`, `findings` and `lines`. A spec that cannot be loaded throws a `SpecError`, as `loadSpec` does.

## When loading fails

`loadSpec` throws a `SpecError` with every problem found, not only the first:

```ts
try {
  await loadSpec("specs/cafe.yaml");
} catch (error) {
  if (error instanceof SpecError) {
    error.exitCode;     // 2: a plan-time error
    error.code;         // the code of the first problem, "AM4404"
    error.diagnostics;  // every problem: code, severity, message, file, line, column, pointer
  }
}
```

The message lists the problems in file order, with paths relative to `cwd`:

```text
3 problems in the OpenAPI spec:
  AM4404 specs/cafe.yaml:2:1 info is missing the required property "version"
  AM4409 specs/cafe.yaml:6:5 GET /orders/{orderId} has a {orderId} segment but no path parameter named "orderId".
  AM4405 specs/cafe.yaml:14:17 Cannot resolve "$ref: #/components/schemas/Order": nothing is there.
```

`formatDiagnostic(diagnostic, { cwd })` prints one finding the same way. The codes are in the [error codes](../technical/error-codes.md#am44xx-openapi-specs): `AM4401` file unreadable, `AM4402` not YAML or JSON, `AM4403` unsupported version, `AM4404` breaks the OpenAPI schema, `AM4405` unresolved `$ref`, `AM4406` remote `$ref`, `AM4407` duplicate `operationId`, `AM4408` derived `operationId` (a warning), `AM4409` path template and parameters disagree, `AM4410` generated files out of date, `AM4411` no spec to generate, `AM4413` unsupported JSON Schema dialect, `AM4414` unknown `operationId`, `AM4418` a run stream that coverage cannot read, `AM4419` a coverage option that cannot be used.

**What is and is not checked.** OpenAPI 3.0 schemas are checked in full, because the 3.0 schema describes them. In 3.1 the Schema Object is a JSON Schema, and the OpenAPI schema checks only that it is an object or a boolean, so a typo inside a 3.1 schema (`type: strng`) is not found at load time.

## Exports

| Export | Kind |
| --- | --- |
| `loadSpec`, `LoadSpecOptions` | function, options |
| `createSpec`, `CreateSpecInput`, `SpecHandle` | function, types |
| `SpecError`, `isSpecError`, `SpecDiagnostic`, `SpecDiagnosticCode`, `formatDiagnostic`, `SPEC_ERROR_EXIT_CODE` | errors |
| `AM4401` to `AM4411`, `AM4413` to `AM4415`, `AM4417` to `AM4419` | the codes as constants |
| `schemaFor`, `standaloneSchema`, `OpenApiSchema`, `StandardSchemaV1`, `StandardJSONSchemaV1`, `StandardIssue`, `StandardResult`, `JsonSchemaOptions`, `JsonSchemaTarget`, `PathSegment`, `SchemaSource` | schemas |
| `deriveOperationId` | the rule for a missing `operationId` |
| `createMatcher`, `SpecMatch` | the matcher behind `spec.match` |
| `computeCoverage`, `renderCoverageMarkdown`, `COVERAGE_VERSION`, `CoverageReport`, `CoverageObservation`, `CoverageExchange`, `CoverageFinding`, `OperationCoverage`, `StatusCoverage`, `CoverageGateConfig` and the other coverage types | [coverage](../../how-to/http-and-apis/openapi-coverage.md) |
| `SpecModel`, `SpecOperation`, `SpecParameter`, `SpecRequestBody`, `SpecResponse`, `SpecContent`, `SchemaRef`, `SpecComponentSchema`, `SpecInfo`, `SpecServer`, `SpecLocation`, `ParameterLocation` | model types |
| `JsonObject`, `JsonSchema`, `JsonValue`, `OpenApiDocument` | JSON types |

`@autometa/openapi/generate` exports `generateOpenapi`, `writeGenerated`, `checkGenerated`, `driftDiagnostics`, `GENERATED_MARKER` and their option and result types. `@autometa/openapi/runner` exports `runGenerateOpenapi`, `formatRunDiagnostics`, `GENERATED_ROOT` and the types of its options and result, and for coverage `runCoverageOpenapi`, `readExchanges`, `parseGate`, `formatCoverageDiagnostics`, `GATE_EXIT_CODE` and `HTTP_EXCHANGE_MEDIA_TYPE`.
