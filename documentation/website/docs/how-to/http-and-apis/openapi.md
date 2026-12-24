---
title: "Read an OpenAPI spec"
sidebar_label: "Load an OpenAPI spec and generate typed code"
description: "Load an OpenAPI spec, check it, and generate typed code from it."
slug: /how-to/http-and-apis/openapi
---

# Read an OpenAPI spec

`@autometa/openapi` reads an OpenAPI 3.0, 3.1 or 3.2 spec from a YAML or JSON file, checks it, and gives your code one model of it: its operations, parameters, responses and schemas. Nothing in a first scenario needs it. Reach for it when your service has a spec and you want your tests to know what the spec says.

This page loads a spec and looks at what comes out. The reference is [OpenAPI specs](../../reference/api/openapi.md).

## Which OpenAPI versions

Autometa reads OpenAPI 3.0.x, 3.1.x and 3.2.x. A 3.0 document is upgraded to the 3.1 model when it loads (`nullable`, for example, becomes a type that includes `null`), so the code you write against the result has one shape whichever version the file declares. A 3.2 document is read as it is, and its `query` operations (the HTTP `QUERY` method, which carries a body) are operations like the others: see [Operations that carry a body: `query`](#operations-that-carry-a-body-query). Swagger 2.0 and versions after 3.2 are not read: such a file stops with [AM4403](../../reference/technical/error-codes.md#am4403). Swagger 2.0 is planned for after 1.0; until then, convert a Swagger 2.0 spec to OpenAPI 3 with a converter first.

A project with `@autometa/autometa` already has it, as `@autometa/autometa/openapi` (with `/openapi/generate` and `/openapi/runner`), and installs nothing more. To use the package on its own, without the framework, install it:

```bash
pnpm add -D @autometa/openapi
```

## A spec to work with

The examples use a small cafe ordering API. Save it as `specs/cafe.yaml`.

```yaml title="specs/cafe.yaml"
openapi: 3.0.3
info:
  title: Cafe ordering API
  version: 1.0.0
servers:
  - url: https://cafe.example.com/api
paths:
  /menu:
    get:
      operationId: listMenu
      summary: List the menu
      tags: [menu]
      parameters:
        - name: category
          in: query
          schema:
            type: string
            enum: [drinks, food]
        - name: x-request-id
          in: header
          schema:
            type: string
      responses:
        '200':
          description: The menu.
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/MenuItem'
  /orders:
    post:
      operationId: createOrder
      summary: Place an order
      tags: [orders]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CreateOrderRequest'
      responses:
        '201':
          description: The order was placed.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Order'
        4XX:
          description: The order was refused.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Error'
  /orders/{orderId}:
    get:
      operationId: getOrder
      summary: Read an order
      tags: [orders]
      parameters:
        - name: orderId
          in: path
          required: true
          schema:
            type: string
            format: uuid
      responses:
        '200':
          description: The order.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Order'
        '404':
          description: No such order.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Error'
components:
  schemas:
    Error:
      type: object
      required: [code, message]
      properties:
        code:
          type: string
        message:
          type: string
    MenuItem:
      type: object
      required: [id, name, priceCents]
      properties:
        id:
          type: string
        name:
          type: string
        priceCents:
          type: integer
        size:
          type: string
          nullable: true
          enum: [small, large]
        category:
          $ref: '#/components/schemas/Category'
    Category:
      description: A menu category, which may hold subcategories.
      type: object
      required: [name]
      properties:
        name:
          type: string
        children:
          type: array
          items:
            $ref: '#/components/schemas/Category'
    CreateOrderRequest:
      type: object
      required: [lines, payment]
      properties:
        lines:
          type: array
          minItems: 1
          items:
            $ref: '#/components/schemas/OrderLine'
        payment:
          $ref: '#/components/schemas/Payment'
        note:
          type: string
          nullable: true
    OrderLine:
      type: object
      required: [itemId, quantity]
      properties:
        itemId:
          type: string
        quantity:
          type: integer
          minimum: 1
    Payment:
      oneOf:
        - $ref: '#/components/schemas/CardPayment'
        - $ref: '#/components/schemas/VoucherPayment'
      discriminator:
        propertyName: kind
    CardPayment:
      type: object
      required: [kind, token]
      properties:
        kind:
          type: string
          enum: [card]
        token:
          type: string
    VoucherPayment:
      type: object
      required: [kind, code]
      properties:
        kind:
          type: string
          enum: [voucher]
        code:
          type: string
    Order:
      type: object
      required: [id, status, lines]
      properties:
        id:
          type: string
          format: uuid
        status:
          type: string
          enum: [placed, preparing, ready]
        lines:
          type: array
          items:
            $ref: '#/components/schemas/OrderLine'
        note:
          type: string
          nullable: true
        replacedBy:
          $ref: '#/components/schemas/Order'
```

The example uses OpenAPI 3.0.3 to show the upgrade working: `size` and `note` are `nullable`, which 3.0 spells differently from 3.1, and `Category` and `Order` refer to themselves. Both are handled below.

## Load it

```ts title="read-spec.ts"
import { loadSpec } from "@autometa/autometa/openapi";

const spec = await loadSpec("specs/cafe.yaml");

console.log(spec.name, spec.declaredVersion, spec.document.openapi);
for (const operation of spec.operations) {
  const statuses = operation.responses.map((response) => response.status).join(" ");
  console.log(operation.id.padEnd(12), operation.method.padEnd(5), operation.path.padEnd(18), statuses);
}
```

```text
cafe 3.0.3 3.1.0
listMenu     GET   /menu              200
createOrder  POST  /orders            201 4xx
getOrder     GET   /orders/{orderId}  200 404
```

- `loadSpec` reads the file and every file it refers to with a relative `$ref`, so a spec split across files comes out as one document.
- `spec.declaredVersion` is what the file says (`3.0.3`). `spec.document.openapi` is `3.1.0`: whatever the version, you get the 3.1 model, so the code you write against it has one shape.
- A status class such as `4XX` comes out in lower case, `4xx`, so `4xx` and `default` look the same however the spec wrote them.
- The name is the file name without its extension. Pass `{ name: "cafe-api" }` to choose it.

## Look an operation up

`spec.operation(id)` gives everything the spec says about one operation. A mistyped id fails with the nearest ids, not with `undefined`.

```ts
const getOrder = spec.operation("getOrder");
console.log(getOrder.parameters.map((p) => `${p.in}:${p.name}`));
// [ 'path:orderId' ]

spec.operation("getOrders");
// AM4414 No operation "getOrders" in cafe. Did you mean getOrder?
```

`spec.ids` lists every id as a constant, so an editor can complete them: `spec.ids.createOrder`.

## What 3.0 and 3.1 look like after loading

OpenAPI 3.0 and 3.1 write the same ideas in different JSON Schema dialects. `loadSpec` rewrites 3.0 as 3.1, so `nullable` is gone:

```ts
console.log(JSON.stringify(spec.document.components.schemas.MenuItem.properties.size));
```

```text
{"type":["string","null"],"enum":["small","large",null]}
```

The full list of rewrites is in the [reference](../../reference/api/openapi.md#how-30-becomes-31).

## Operations that carry a body: `query`

OpenAPI 3.2 lets a path item have a `query` operation: the HTTP `QUERY` method, which is safe and idempotent like `GET` but takes a request body. It suits a search whose filter is too large or too structured for a query string. A 3.0 or 3.1 spec has no such key (it is an [AM4404](../../reference/technical/error-codes.md#am4404) error there), so this section needs a spec that declares `openapi: 3.2.0`:

```yaml title="specs/cafe-3.2.yaml"
openapi: 3.2.0
info: { title: Cafe orders, version: '2.0.0' }
paths:
  /orders/search:
    query:
      operationId: searchOrders
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              properties:
                status: { type: string, enum: [open, paid] }
      responses:
        '200': { description: The orders that match. }
        '400': { description: The filter is not valid. }
```

Load it and the operation is there, with the method `QUERY`:

```ts
import { loadSpec } from "@autometa/autometa/openapi";

const spec = await loadSpec("specs/cafe-3.2.yaml", { name: "cafe" });

const search = spec.operation("searchOrders");
console.log(search.method, search.path);               // QUERY /orders/search
console.log(spec.match("QUERY", "/orders/search"));   // { operationId: "searchOrders", template: "/orders/search", ambiguous: false }
```

Everything that works from an operation works from this one:

- **The HTTP client** sends it with [`.query()`](../../reference/api/http-client.md#searching-with-a-body-query), and a client with the spec attached records the call as `searchOrders`.
- **The steps** send it with `When I QUERY /orders/search` and a request body, or `request: "QUERY /orders/search"` in a mapped step (the HTTP steps pages list both).
- **`autometa generate openapi`** writes `SearchOrdersRequest` and `SearchOrdersResponse` types and lists `searchOrders` with `method: "QUERY"` in the generated spec.
- **`autometa coverage openapi`** counts it as an operation, and its `200` and `400` as statuses, in [API coverage](./openapi-coverage.md).

## When the spec is wrong

A spec with problems fails with all of them at once, each with its file and line, so you fix them in one pass. This one has three:

```yaml title="specs/cafe-broken.yaml"
openapi: 3.0.3
info:
  title: Cafe ordering API
paths:
  /orders/{orderId}:
    get:
      operationId: getOrder
      responses:
        '200':
          description: The order.
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Order'
```

```text
3 problems in the OpenAPI spec:
  AM4404 specs/cafe-broken.yaml:2:1 info is missing the required property "version"
  AM4409 specs/cafe-broken.yaml:6:5 GET /orders/{orderId} has a {orderId} segment but no path parameter named "orderId".
  AM4405 specs/cafe-broken.yaml:14:17 Cannot resolve "$ref: #/components/schemas/Order": nothing is there.
```

Each code has a section in the [error codes](../../reference/technical/error-codes.md#am44xx-openapi-specs) page. For a spec your team does not own, `loadSpec("specs/vendor.yaml", { validate: "warn" })` loads it anyway and keeps the findings in `spec.diagnostics` as warnings.

## Generate typed code

A loaded spec knows its operations at run time, but TypeScript does not: `spec.operation("getOrder")` is an `unknown` shape to the editor. Generating code from the spec fixes that. You get a type for every schema and for each operation's parameters, bodies and responses, and a schema for each body that checks real values. You commit the files, so a reviewer sees what a spec change did to them, and the compiler points at every place your code no longer fits.

The generator is part of `@autometa/openapi`, and the command is part of `@autometa/cli`. `@autometa/autometa` brings both, so a project that has it installs nothing more; without it, install the two (`pnpm add -D @autometa/cli @autometa/openapi`). Then tell the config where the spec is:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    openapi: {
      specs: {
        cafe: { source: "specs/cafe.yaml" },
      },
    },
  },
});
```

The key under `specs` is the spec's name. The code goes into a folder of that name, under `src/generated/openapi`. Run the command:

```bash
pnpm exec autometa generate openapi
```

```text
cafe: specs/cafe.yaml -> src/generated/openapi/cafe: 4 written
```

Run it again and it changes nothing (`4 unchanged`). Give spec names to generate only those (`autometa generate openapi cafe`).

`types.ts` holds the types. Each component schema becomes a type named after it, with `nullable` read as `| null`, `oneOf` as a union and a `$ref` cycle as a plain reference to the type itself:

```ts
/** #/components/schemas/MenuItem */
export type MenuItem = {
  id: string;
  name: string;
  priceCents: number;
  size?: "small" | "large" | null;
  category?: Category;
};

/**
 * A menu category, which may hold subcategories.
 *
 * #/components/schemas/Category
 */
export type Category = {
  name: string;
  children?: Category[];
};
```

Each operation gets types named after its `operationId`, with parameters split by where they are, and a comment that says where in the spec it came from:

```ts
/** Query parameters of listMenu (GET /menu, specs/cafe.yaml:9). */
export type ListMenuQueryParams = {
  category?: "drinks" | "food";
};

/** Header parameters of listMenu (GET /menu, specs/cafe.yaml:9). */
export type ListMenuHeaderParams = {
  "x-request-id"?: string;
};

/** Response 200 of listMenu (GET /menu, specs/cafe.yaml:9). */
export type ListMenuResponse200 = MenuItem[];

/** Any successful (2xx) response of listMenu. */
export type ListMenuResponse = ListMenuResponse200;
```

The [reference](../../reference/api/openapi.md#generating-code) has every naming and type rule. Use the types where you build requests and read responses:

```ts title="src/orders.ts"
import type { CreateOrderRequest, GetOrderResponse } from "./generated/openapi/cafe";

export const request: CreateOrderRequest = {
  lines: [{ itemId: "latte", quantity: 1 }],
  payment: { kind: "card", token: "tok_123" },
};

export const describeOrder = (order: GetOrderResponse): string => `${order.id} is ${order.status}`;
```

Change `kind: "card"` to `kind: "cash"` and the file no longer compiles, because the spec says a payment is a card or a voucher.

### Import the generated code by name

A path alias keeps the long folder out of every import. In `tsconfig.json`:

```json title="tsconfig.json"
{
  "compilerOptions": {
    "paths": { "#openapi/*": ["./src/generated/openapi/*"] }
  }
}
```

```ts
import type { Order } from "#openapi/cafe";
```

The alias is for the compiler. Vitest, Jest and Playwright resolve imports from their own configuration, so give the runner you use the same alias (for Vitest, `resolve.alias`). Autometa does not add one for you yet.

### Check a value against the spec

`schemas.ts` has a schema for each component, request body and response. It checks with the spec's own JSON Schema, and it is a [Standard Schema](https://standardschema.dev), so you need no schema library:

```ts title="check-order.ts"
import { schemas } from "./generated/openapi/cafe";

const result = schemas.Order["~standard"].validate({
  id: "7",
  status: "lost",
  lines: [{ itemId: "latte", quantity: "2" }],
});

for (const issue of result.issues ?? []) {
  console.log(`${issue.path?.join(".")}: ${issue.message}`);
}
```

```text
id: must be a valid uuid
status: must be one of: "placed", "preparing", "ready"
lines.0.quantity: expected integer, got string
```

### Keep it in step with the spec

Generated code goes stale when the spec changes, so check it in CI. `--check` writes nothing; it compares, and exits with 1 when a file differs:

```bash
pnpm exec autometa generate openapi --check
```

```text
cafe: src/generated/openapi/cafe is up to date
```

After `priceCents` is renamed to `price` in the spec and nothing is regenerated, it prints this on stderr and exits with 1. Every generated file carries the spec's hash in its header, so every file is reported:

```text
AM4410 src/generated/openapi/cafe/index.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
AM4410 src/generated/openapi/cafe/schemas.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
AM4410 src/generated/openapi/cafe/spec.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
AM4410 src/generated/openapi/cafe/types.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.
```

In a GitHub Actions workflow it is one step:

```yaml
- run: pnpm exec autometa generate openapi --check
```

Regenerating only ever writes files that start with `// @generated by autometa`, so your own files can sit in the same folder. To use a different spec file per environment, or to load a spec your team does not own, see [`openapi` in the configuration reference](../../reference/technical/configuration.md#openapi-specs).

## Give a client its spec by name

A suite that calls the service gives its HTTP client the spec, so each call is named by the operation it belongs to. The config already says where the spec is, so the client takes the spec by the name the config gives it, and nothing reads the file twice:

```ts title="autometa.config.ts"
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } },
  },
});
```

```ts title="src/suite.ts"
import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  env: defineEnv({ CAFE_URL: e.url().default("http://localhost:4000") }),
  fixtures() {
    return {
      http: httpClient(({ env }) => ({ baseUrl: env.CAFE_URL, spec: "cafe" })),
    };
  },
});
```

`spec: "cafe"` is the `cafe` of `openapi.specs`. It is the same resolution `autometa coverage openapi` and `autometa generate openapi` use: the `source` is read relative to the project's folder, whatever folder the command was run from, and `validate: "warn"` in the config applies to the client too. Two things follow:

- **The file is read once per process,** when the client makes its first call. Every scenario's client, and every client derived from it with `.with(...)`, shares that one load. To read the spec before the first call, `await http.resolveSpec()`.
- **A call counts toward the spec exactly as with a spec object.** The ledger record names the spec and its hash, so [`autometa coverage openapi`](./openapi-coverage.md) measures it the same way.

A name works wherever a spec was taken: `HTTP.create({ spec: "cafe" })`, `http.with({ spec: "cafe" })`, `http.withSpec("cafe")`, `httpClient({ spec: "cafe" })`, and the `spec` and `specs` of [`defineHttpSteps`](./mapped-http-steps.md). A spec object still works, for a spec you build yourself (`createSpec(...)`) or load in a script (`await loadSpec(...)`).

A name the config does not have fails as the client is built, and says what the config does have:

```text
AM4112: The HTTP client was given the spec "caffe", but the config's `openapi.specs` has no spec of that name. Known: cafe. Did you mean "cafe"?
```

The name is a plain string for now: the compiler does not know the names in your config, so a typo is found when the client is built, not when you type it. A script that runs outside Autometa has no config to look in; pass it a spec object there ([`AM4112`](../../reference/technical/error-codes.md#am4112)). The reference is [By name, from the config](../../reference/api/http-client.md#by-name-from-the-config).

## Next

What is not read yet: Swagger 2.0 documents, the parts of OpenAPI 3.2 other than `query` operations, and specs fetched from a URL. What is not generated yet: the `operations.ts` classes that tie an operation to the HTTP client, which wait for the client's operation support.
