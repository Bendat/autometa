---
sidebar_position: 9
---

# Read an OpenAPI spec

`@autometa/openapi` reads an OpenAPI 3.0 or 3.1 spec from a YAML or JSON file, checks it, and gives your code one model of it: its operations, parameters, responses and schemas. Nothing in a first scenario needs it. Reach for it when your service has a spec and you want your tests to know what the spec says.

This page loads a spec and looks at what comes out. The reference is [OpenAPI specs](../reference/openapi.md).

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

It is OpenAPI 3.0.3 on purpose: `size` and `note` are `nullable`, which 3.0 spells differently from 3.1, and `Category` and `Order` refer to themselves. Both are handled below.

## Load it

```ts title="read-spec.ts"
import { loadSpec } from "@autometa/openapi";

const spec = loadSpec("specs/cafe.yaml");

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

The full list of rewrites is in the [reference](../reference/openapi.md#how-30-becomes-31).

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

Each code has a section in the [error codes](../reference/error-codes.md#am44xx-openapi-specs) page. For a spec your team does not own, `loadSpec("specs/vendor.yaml", { validate: "warn" })` loads it anyway and keeps the findings in `spec.diagnostics` as warnings.

## Next

Generating typed code from the spec comes next, as the second part of this feature. What is not read yet: Swagger 2.0 and OpenAPI 3.2 documents, and specs fetched from a URL.
