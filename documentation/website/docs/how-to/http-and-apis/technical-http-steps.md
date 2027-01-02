---
title: "Technical HTTP steps"
description: "Write a Karate-style API test where the verb, the route and the status are in the feature text, with the built-in technical HTTP steps."
slug: /how-to/http-and-apis/technical-http-steps
---

# Technical HTTP steps

This page shows how to write an API test in which the verb, the route and the status code are in the feature text, with the built-in `httpSteps`. It builds one complete suite, from the client to a failing check, and then shows each step on its own.

## When to use this

Everywhere else in these docs, a feature speaks business language: it says "the barista cancels the order", and a step definition or a [mapping](./mapped-http-steps.md) holds the route, the verb and the status. The technical HTTP steps are the one place where the routes, verbs and status codes are in the feature text, and they are for suites whose subject is the API itself:

- contract and protocol tests, where the route and the status code are the claim;
- smoke tests that check a deployed service answers;
- tests written by people who think in requests and responses, and know Karate or a similar tool (see [Coming from Karate](../../migrating/coming-from-karate.md)).

If the readers of the feature are not API people, [map business phrases to HTTP calls](./mapped-http-steps.md) instead. The two kinds of step can sit in one project, and in one module.

## Before you start

You need a project with a node whose world provides an `http` client. The examples use the café project in [`examples/suite-tree-cafe`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe), whose root declares the client like this:

```ts title="src/suite.ts" file=examples/suite-tree-cafe/src/suite.ts region=http
http: httpClient(({ env, app }) => ({
  baseUrl: env.CAFE_URL ?? app.stub.url,
  headers: { "api-key": env.CAFE_API_KEY },
  capture: true,
})),
```

The base URL and the `api-key` header come from the environment, so the same suite runs against a stand-in service or a deployed one. Everything below is in the café's `technical` module, [`src/groups/api/technical`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/technical). The café's stand-in service answers each of the routes the suite calls.

## 1. Attach the steps and give them a client

A request made by the technical steps carries a base URL, headers and a bearer token. Put what every request shares on the client, not in the feature: a header or a body set by a step is used by the next request only (see [the request draft](#the-request-draft)). The module here derives an `ordersApi` client from the root's `http`, with the barista's token from a class that signs in once for each feature file (`BaristaSession`, see [Compose fixtures from classes](../steps-and-data/compose-fixtures-from-classes.md)), and points the steps at it:

```ts title="src/groups/api/technical/node.ts" file=examples/suite-tree-cafe/src/groups/api/technical/node.ts
import { provide } from "@autometa/autometa";
import { httpOutcomeSteps, httpSteps } from "@autometa/autometa/http/steps";
import { http } from "../../../tokens";
import { api } from "../node";
import { BaristaSession } from "./barista-session";
import { ordersApi as ordersApiOf } from "./orders-api";

/** Functions a placeholder may call besides the built-ins: `#(cents('4.5'))` is `450`. */
const functions = { cents: (amount: unknown) => Math.round(Number(amount) * 100) };

/**
 * `api/technical`: the technical HTTP steps, where the route, the verb and the status are in the feature text.
 *
 * Everything that every request of the module shares lives on the client, which a request draft would forget after
 * its first call: `ordersApi` is the root's `http` (so the base URL and the `api-key` come from the env, as everywhere
 * in the cafe) with the barista's bearer token and an `accept` header added. The token is a fixture of the module: a
 * barista signs in once for each feature file, and the client carries the token from then on.
 *
 * `httpSteps.with(...)` points the steps at that client, says where the payload files are, gives the check tables
 * the name `response error` for the `error` field, names the response `orders response` in messages and for
 * `httpOutcomeSteps`, which the module attaches too, and adds the `cents` function to the ones a placeholder can call.
 */
export const technical = api.module("technical", {
  use: [
    httpSteps.with({
      http: "ordersApi",
      payloadDir: "src/groups/api/technical/payloads",
      fields: { "response error": "error" },
      responsePhrase: "orders response",
      functions,
    }),
    httpOutcomeSteps,
  ],
  fixtures({ layers }) {
    return layers(
      // Signs in once for each feature file (Karate's callonce) and keeps the token for its scenarios: the class says so.
      { barista: provide(BaristaSession) },
      { ordersApi: provide.factory(ordersApiOf, { deps: [http, BaristaSession] }) }
    );
  },
});
```

`httpSteps.with({ http: "ordersApi" })` is how a technical pack is pointed at a client other than `http`, and `httpOutcomeSteps` adds the steps that [check an outcome by name](#outcome-steps). `payloadDir` is where `Given the request body is the file` looks, and `fields` gives a name to a field in check tables. [Customise the steps](#customise-the-steps) lists the options.

## 2. Write the suite

The suite is one feature file, [`orders-api.feature`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature). A Background places an order from a payload file, and saves the response as `placed` so that every scenario can name the order:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=background
Background:
  Given the request body is the file "latte-order.json"
  When I POST /orders
  Then the status is 201
  And I save the response as "placed"
```

`I save the response as "placed"` keeps the response under a name. A later step reads it with a `#(...)` placeholder: `#(placed.data.id)` is the `id` in the body, `#(placed.status)` the status code, and `#(placed.headers.content-type)` a header.

### Read

A read checks the status, a header, and the whole body. The body check uses fuzzy markers: `#uuid` is any UUID, `#number` any number, `#ignore` any value or none, and `#toBeOnTheMenu` is a matcher the café's root declares with `defineMatcher`.

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=read
Scenario: Reading the order back
  When I GET /orders/#(placed.data.id)
  Then the status is "OK"
  And the response header "content-type" is "#regex ^application/json"
  And the response matches:
    """json
    {
      "id": "#uuid",
      "drink": "#toBeOnTheMenu",
      "quantity": 2,
      "size": "12oz",
      "shots": 2,
      "status": "queued",
      "total": "#number",
      "path": "#string",
      "key": "#ignore"
    }
    """
```

### Update

A `PUT` sends the new body from a doc string. The check is a table, which says the same as a doc string with less ceremony. The response is saved again, as `changed`, so the next step reads the order back by the id it returned:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=update
Scenario: Changing the order, then reading it back
  Given the request body is:
    """json
    {
      "drink": "cortado",
      "quantity": 3,
      "size": "16oz"
    }
    """
  When I PUT /orders/#(placed.data.id)
  Then the status is 200
  And the response contains:
    | drink  | cortado |
    | size   | 16oz    |
    | status | queued  |
  And I save the response as "changed"
  When I GET /orders/#(changed.data.id)
  Then the response contains:
    """json
    {
      "quantity": 3,
      "total": 12,
      "shots": 1
    }
    """
```

A partial change is a `PATCH`, and the check names only what matters:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=patch
Scenario: Moving the order along with a partial update
  Given the request body is:
    """json
    { "status": "brewing" }
    """
  When I PATCH /orders/#(placed.data.id)
  Then the status is 200
  And the response contains:
    """json
    {
      "drink": "latte",
      "status": "brewing"
    }
    """
```

### Delete

A `DELETE` has no body to check, so the scenario reads the order again and checks that it is gone:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=delete
Scenario: Cancelling the order
  When I DELETE /orders/#(placed.data.id)
  Then the status is 204
  When I GET /orders/#(placed.data.id)
  Then the status is 404
  And the response matches:
    """json
    { "error": "order not found" }
    """
```

### Several rows

A Scenario Outline runs one scenario for each row. The row's values are in the doc strings, as they are in any Gherkin step:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=outline
Scenario Outline: Pricing <drink> by the cup
  Given the request body is:
    """json
    {
      "drink": "<drink>",
      "quantity": <quantity>
    }
    """
  When I POST /orders
  Then the status is 201
  And the response contains:
    """json
    {
      "drink": "<drink>",
      "total": <total>
    }
    """

  Examples:
    | drink    | quantity | total |
    | espresso | 1        | 3     |
    | latte    | 2        | 8     |
    | cortado  | 3        | 12    |
```

### Errors

An error is a response like any other: say what status it has and what the body says. The first scenario names a field of the body with a name from `fields` (`response error` is the `error` field, set in `node.ts`). The second checks a refusal in detail, a marker inside the nested `fields` object:

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=errors
Scenario: An order nobody placed is a 404
  When I GET /orders/#(uuid)
  Then the status is 404
  And the response contains:
    | response error | order not found |

Scenario: An order with no drink is refused with the fields that are wrong
  Given the request body is:
    """json
    { "quantity": 0 }
    """
  When I POST /orders
  Then the status is 400
  And the response matches:
    """json
    {
      "error": "VALIDATION_FAILED",
      "fields": {
        "drink": "is required",
        "quantity": "#regex ^must be a whole number"
      }
    }
    """
```

## 3. Run it

```bash
pnpm exec autometa run --standalone src/groups/api/technical/orders-api.feature
```

```text
Feature: Orders API
  ✓ Scenario: Reading the order back (60 ms)
  ✓ Scenario: Changing the order, then reading it back (14 ms)
  ✓ Scenario: Moving the order along with a partial update (7 ms)
  ✓ Scenario: Cancelling the order (13 ms)
  ✓ Scenario: An order nobody placed is a 404 (5 ms)
  ✓ Scenario: An order with no drink is refused with the fields that are wrong (6 ms)
  Scenario Outline: Pricing <drink> by the cup
    ✓ Example: Pricing espresso by the cup [drink: espresso · quantity: 1 · total: 3] (5 ms)
    ✓ Example: Pricing latte by the cup [drink: latte · quantity: 2 · total: 8] (6 ms)
    ✓ Example: Pricing cortado by the cup [drink: cortado · quantity: 3 · total: 12] (5 ms)
Environment: default | Total: 9 | Passed: 9 | Duration: 131 ms
```

The scenario Outline prints one line for each row, with its values.

## 4. Read a failure

Change the read scenario to expect `"status": "ready"` and the check fails. The failure says which step, what it expected, what it received, and which request made the response, with every secret masked:

```text
Feature: Orders API
  ✗ Scenario: Reading the order back (104 ms)
    ✓ Given the request body is the file "latte-order.json"
    ✓ When I POST /orders
        attached POST /orders 201 (text/plain, 553 B)
    ✓ Then the status is 201
    ✓ And I save the response as "placed"
    ✓ When I GET /orders/#(placed.data.id)
        attached GET /orders/60ed7042-1a16-45d8-85ff-ec6d97157473 200 (text/plain, 528 B)
    ✓ Then the status is "OK"
    ✓ And the response header "content-type" is "#regex ^application/json"
    ✗ And the response matches:  src/groups/api/technical/orders-api.feature:18
        attached HTTP check failed: orders response (text/plain, 1.2 kB)

        EnsureError: response 'orders response' body must match expected payload
        matches(expected)
        Expected the received value to match

        Expected: {"drink": "latte", "id": "60ed7042-1a16-45d8-85ff-ec6d97157473", "key": "‹CAFE_API_KEY›", "path": "/orders", "quantity": 2, "shots": 2, "size": "12oz", "status": "ready", "total": 8}
        Received: {"drink": "latte", "id": "60ed7042-1a16-45d8-85ff-ec6d97157473", "key": "‹CAFE_API_KEY›", "path": "/orders", "quantity": 2, "shots": 2, "size": "12oz", "status": "queued", "total": 8}

        - Expected
        + Received

        @@ -4,8 +4,8 @@
            "key": "‹CAFE_API_KEY›",
            "path": "/orders",
            "quantity": 2,
            "shots": 2,
            "size": "12oz",
        -   "status": "ready",
        +   "status": "queued",
            "total": 8,
          }

        'orders response', made by: I GET /orders/#(placed.data.id)
          → GET http://127.0.0.1:64538/orders/60ed7042-1a16-45d8-85ff-ec6d97157473
            accept: application/json
            api-key: ‹CAFE_API_KEY›
            authorization: Bearer ‹BARISTA_TOKEN›
          ← 200 OK   3 ms
            {"id":"60ed7042-1a16-45d8-85ff-ec6d97157473","drink":"latte","quantity":2,"size":"12oz","shots":2,"status":"queued","total":8,"path":"/orders","key":"‹CAFE_API_KEY›"}
```

`Received` is the body that came back. `Expected` writes a value that its marker accepted as it was received, so the `-` and `+` lines show only what differs; a marker that refused its value stays, written as the matcher it became (`Any<Number>`). The request block shows what was sent and what came back, `‹CAFE_API_KEY›` is the `api-key` that the environment declares secret, and `‹BARISTA_TOKEN›` is the token the fixture registered with `registerSecrets`. The output goes on with the place of the step in the pack, which is left out here. A status that is not what the step expects gives the same block with a shorter message:

```text
EnsureError: response 'orders response' must have status 200 (OK)
expected status 200 (OK), received 404 (Not Found)
```

### What is masked

A header that carries a credential is masked by its name: `authorization` and `proxy-authorization` (the scheme stays), `cookie`, `set-cookie`, `x-api-key` and `api-key`, whatever the case. That holds for a token that no env declares as well. If the fixture did not call `registerSecrets`, the same failure shows the token as `Bearer ‹masked›` instead of `Bearer ‹BARISTA_TOKEN›`:

```text
        'orders response', made by: I GET /orders/#(placed.data.id)
          → GET http://127.0.0.1:64538/orders/60ed7042-1a16-45d8-85ff-ec6d97157473
            accept: application/json
            api-key: ‹CAFE_API_KEY›
            authorization: Bearer ‹masked›
```

The list of headers is fixed. To mask the value of any other header, register the value with `registerSecrets`, as the fixture above does; it is then masked wherever it appears, with the name you gave it. The [HTTP client reference](../../reference/api/http-client.md#credential-headers) has the rules for each header.

## One feature at a time

Each scenario below is in [`tour.feature`](https://github.com/Bendat/autometa/tree/main/examples/suite-tree-cafe/src/groups/api/technical/tour.feature), and runs against the café's stand-in service.

### Base URL

The client has a base URL, so a scenario seldom needs one. `Given the base url is {string}` replaces it for the rest of the scenario, which suits a service that says where another one lives. The value is a `#(...)` template, so it can come from the environment (`#(env.CAFE_URL)`) or from a saved response, as it does here:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=base-url
Scenario: Pointing the rest of the scenario at another base URL
  When I GET /health
  And I save the response as "service"
  Given the base url is "#(service.data.url)"
  When I GET /menu/espresso
  Then the status is 200
  And the response contains:
    | drink | espresso |
```

### Headers

`Given the header` adds one header to the next request, and `Given the headers are:` adds a table of them. Values may be placeholders: `#(uuid)` is a new UUID and `#(now)` the current time as an ISO 8601 string. The café's `/echo` route answers with what it was sent, which makes the check possible:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=headers
Scenario: Sending headers with one request
  Given the header "x-request-id" is "#(uuid)"
  And the headers are:
    | x-trace  | tour-1     |
    | x-sent   | #(now)     |
  When I GET /echo
  Then the status is 200
  And the response contains:
    """json
    {
      "headers": {
        "x-request-id": "#uuid",
        "x-trace": "tour-1",
        "x-sent": "#regex ^\\d{4}-\\d{2}-\\d{2}T"
      }
    }
    """
```

### Query parameters

`Given the query parameter` and `Given the query parameters are:` add parameters to the next request. A query in the route works too, and the two are joined:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=query
Scenario: Sending query parameters
  Given the query parameter "drink" is "latte"
  And the query parameters are:
    | size  | 12oz |
    | extra | 2    |
  When I GET /echo
  Then the response contains:
    """json
    {
      "query": { "drink": "latte", "size": "12oz", "extra": "2" }
    }
    """

Scenario: Putting the query in the route
  When I GET /orders?drink=cortado
  Then the status is 200
  And the response contains:
    """json
    { "orders": "#[]" }
    """
```

### Request bodies

`Given the request body is:` takes a doc string, and parses it as JSON when it is tagged `json` or opens with `{` or `[`. Any other doc string is sent as text, `true` and `42` included: a request body is sent as it is written. `Given the request body is the file` reads a file from `payloadDir`. Both fill in `#(...)` placeholders before they send, so a payload file can use a saved response:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=body
Scenario: Sending a body written in the feature, and one read from a file
  Given the request body is:
    """json
    { "drink": "espresso", "quantity": 1, "size": "8oz" }
    """
  When I POST /orders
  And I save the response as "first"
  Then the status is 201
  Given the request body is the file "double-order.json"
  When I POST /orders
  Then the status is 201
  And the response contains:
    """json
    { "drink": "espresso", "quantity": 2, "size": "8oz", "total": 6 }
    """
```

```json title="src/groups/api/technical/payloads/double-order.json" file=examples/suite-tree-cafe/src/groups/api/technical/payloads/double-order.json
{
  "drink": "#(first.data.drink)",
  "quantity": 2,
  "size": "#(first.data.size)"
}
```

A body that is not JSON is sent as text. Set the `content-type` yourself when the service expects one:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=text-body
Scenario: Sending text as it is
  Given the header "content-type" is "text/plain"
  And the request body is:
    """
    two flat whites, please
    """
  When I POST /echo
  Then the response contains:
    """json
    { "body": "two flat whites, please" }
    """
```

### Null, absent, and the overlay step

Two words say what JSON cannot say in a feature file, in any value of a request: a field that is `null`, and a field that is not there. Write one of them as the whole value:

| You write | The request has |
| --- | --- |
| `"#null"` | the field, with the value `null` |
| `"#notpresent"` | no such field. In an array, no such element |
| `\#null` or `\#notpresent` | the text `#null` or `#notpresent`. In a JSON doc string the backslash is written twice, `"\\#null"`, as JSON needs |
| `"#fff"`, `"#nullable"`, `"call #null"` | the text, as it is. Only a value that is exactly a marker is one |

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=request-markers
Scenario: Sending null, and leaving a field out
  Given the request body is:
    """json
    {
      "drink": "latte",
      "note": "#null",
      "size": "#notpresent",
      "extras": ["#notpresent", "oat milk"],
      "label": "\\#null",
      "colour": "#fff"
    }
    """
  When I POST /echo
  Then the response contains:
    """json
    {
      "body": {
        "drink": "latte",
        "note": null,
        "size": "#notpresent",
        "extras": ["oat milk"],
        "label": "\\#null",
        "colour": "\\#fff"
      }
    }
    """
```

The markers are read in a body that is JSON, in a `.json` payload file, and in the values of the overlay table below. A [mapped step](./mapped-http-steps.md#markers-in-a-request) reads them in its path, query, headers and body, and in its step tables. The `the header` and `the query parameter` steps send the text as written. Each is read once, where it is written, and is a value of its own from then on (`null`, or "not there"), never text that is read again: a value a placeholder made is a value and not a marker, so `"#(env.NOTE)"` is the text `#null` when `NOTE` is `#null`, and a step table cell that is `"#null"` in quotes is the text. Written as a whole cell or value, `#null` and `#notpresent` are the markers; to get `null` out of a placeholder, have a function answer `null` or `absent`. A function in a placeholder can leave a field out by answering with `absent`, which `@autometa/autometa/http/steps` exports (`functions: { orNothing: (value) => value === "" ? absent : value }`). A body that is text (an untagged doc string, a `.txt` file) is sent as written, markers and all.

The markers in a request are the ones that [check a response](#markers): in a check `#notpresent` says a key is missing, and in a request it makes it missing.

`Given the request body is the file {string} with:` changes a few fields of a payload file without a file of its own for each case. The table has two columns, a path and a value. The file's placeholders and markers are read first, and then the rows are applied in the order written, each with its own path (`source.pos`, `lines[1].sku`; a path the file does not have is made):

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=overlay
Scenario: Changing a few fields of a payload file
  Given the request body is the file "latte-order.json" with:
    | drink      | flat white  |
    | quantity   | 3           |
    | shots      | #notpresent |
    | note       | #null       |
    | extras.oat | true        |
  When I POST /echo
  Then the response contains:
    """json
    {
      "body": {
        "drink": "flat white",
        "quantity": 3,
        "size": "12oz",
        "shots": "#notpresent",
        "note": null,
        "extras": { "oat": true }
      }
    }
    """
```

A value in the second column is read in this order, and the first that fits is the value:

1. `#null`, which is `null`, and `#notpresent`, which takes the field out;
2. a whole placeholder, `#(first.data.id)`, which keeps the type of what it resolves to;
3. a JSON number, `true`, `false`, a JSON string in double quotes, an object or an array;
4. otherwise the text as written, with its placeholders filled in.

So `200` is a number, `"200"` is the text 200, `true` is a boolean, and `Fake Product New Name` is text. It is JSON's own reading and not a guess: `yes` is text, `1,5` is text, `007` is text, and `null` without the `#` is text. A value that opens like JSON (`{`, `[` or a double quote) and is not valid JSON, such as `"unfinished`, is [AM4505](../../reference/technical/error-codes.md#am4505), so a typo is not sent as text. A value that a placeholder produced is not read again, so a `#(...)` that makes the text `#null` sends the text.

That is what makes one Scenario Outline able to break one field at a time, in the three ways a request can be wrong:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=overlay-outline
Scenario Outline: An order with <case> is refused
  Given the request body is the file "latte-order.json" with:
    | <field> | <value> |
  When I POST /orders
  Then the status is 400
  And the response contains:
    | error | VALIDATION_FAILED |

  Examples:
    | case                         | field    | value       |
    | no drink                     | drink    | #notpresent |
    | a null drink                 | drink    | #null       |
    | a drink that is a number     | drink    | 42          |
    | a quantity that is text      | quantity | two         |
    | a quantity in quotes         | quantity | "2"         |
    | a quantity that is zero      | quantity | 0           |
```

The same words work in a table of your own steps: a column of type `json` reads its cells this way ([JSON cells](../../reference/api/data-tables.md#json-cells-absent-null-or-a-value)).

### Messages in envelopes

A service that consumes events over HTTP is sent a delivery, not the data: a Pub/Sub push, or a CloudEvent. Give the pack the [envelope](./test-an-event-consumer.md#7-from-steps) the service is delivered in, with `httpSteps.with({ envelope: pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" }) })`, and a step says what is in it, as "the message":

```gherkin title="a feature of your own" file=none reason="the example suite sends its messages through a mapped pack"
Given the message attributes are:
  | origin | warehouse |
And the message is:
  """
  { "type": "stock.received", "sku": "beans", "quantity": 5 }
  """
When I POST /events
Then the status is 200
```

The request body is the push delivery, with the payload as base64 `data`; `the request body is:` still means the body as written. A request has one or the other, never both.

| Step | Does |
| --- | --- |
| `Given the message is:` | The payload, from a doc string read as `the request body is:` reads it |
| `Given the message is the file {string}` | The payload, from a file under `payloadDir` |
| `Given the message is the file {string} with:` | The file, with each row setting a path, as [the overlay step](#null-absent-and-the-overlay-step) does |
| `Given the message attributes are:` | The attributes: Pub/Sub attributes, or CloudEvents extension attributes |

The message is wrapped when the request is sent, so `Given POST /events succeeded` sends it as setup, and fails the step unless the answer is a `2xx`. A header set by a step wins over the envelope's.

#### Read a message in a response

Where a response holds a message your service published (a Pub/Sub emulator's pull answer, a mock's request journal), name the path to it. The pack's envelope unwraps the value there, and the check compares the payload:

```gherkin title="a feature of your own" file=none reason="the example suite reads its messages through a mapped pack"
When I POST /v1/projects/local-project/subscriptions/stock-events:pull
Then the message at "receivedMessages[0]" contains:
  | type | stock.booked |
  | sku  | beans        |
And the message attributes at "receivedMessages[0]" contain:
  | origin | warehouse |
```

| Step | Reads |
| --- | --- |
| `Then the message at {string} matches:` and `contains:` | The value at a path of the response body |
| `Then the response message matches:` and `contains:` | The whole response, headers and body: the form a binary CloudEvent needs |
| `Then the message attributes at {string} contain:` | The attributes of the message at a path. Names are as written, values are compared as text |

A doc string or a table is read as it is for `the response matches:`, with every `#` marker and placeholder. A value that is not the envelope's shape fails the step with [`AM4509`](../../reference/technical/error-codes.md#am4509) and shows the exchange. A later request reads inside a message with [functions](#functions), since a saved response holds the body as it came: `#(parseJson(decodeBase64(pulled.data.receivedMessages[0].message.data)).sku)`.

A failure shows the decoded message before the wire body, with [secrets masked inside it](./test-an-event-consumer.md#8-what-a-failure-and-the-report-show).

A step about a message on a pack without an envelope fails with [`AM4508`](../../reference/technical/error-codes.md#am4508).

### Verbs

There is a step for `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `QUERY`, `HEAD` and `OPTIONS`. They all read `I <VERB> <route>`, and the route is one word, with `#(...)` placeholders filled in. `QUERY` is the HTTP method for a search that carries its criteria in a body: safe to repeat, like `GET`, with a body, like `POST`:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=verbs
Scenario: Every verb the steps know
  When I POST /echo
  Then the response contains:
    | method | POST |
  When I PUT /echo
  Then the response contains:
    | method | PUT |
  When I PATCH /echo
  Then the response contains:
    | method | PATCH |
  When I DELETE /echo
  Then the response contains:
    | method | DELETE |
  Given the request body is:
    """
    { "status": "queued" }
    """
  When I QUERY /echo
  Then the response contains:
    | method | QUERY |
  When I OPTIONS /orders
  Then the status is 204
  And the response header "allow" is "GET, HEAD, POST, PUT, PATCH, DELETE, QUERY, OPTIONS"
  When I HEAD /health
  Then the status is 200
```

### A request as setup

`Given <VERB> <route> succeeded` sends the request as `When I <VERB> <route>` does, with the same draft, and fails the step unless the answer is a `2xx`. The failure shows the exchange, at the line that set the scenario up and not at a later check. It is there for the same eight verbs, and the response is the current one afterwards, so it can be saved or checked:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=setup
Scenario: A request that sets the scenario up must succeed
  Given the request body is:
    """json
    { "drink": "latte" }
    """
  And POST /orders succeeded
  And I save the response as "placed"
  When I GET /orders/#(placed.data.id)
  Then the status is 200
```

It is a `Given`, so write it with `Given`, `And`, `But` or `*`: a line that starts with `When` or `Then` does not match it. `When I POST` is unchanged and keeps whatever it is answered, after a `Given` too.

### Searching with `QUERY`

`When I QUERY /route` sends a request with a body, as `POST` does, and is safe to repeat, as `GET` is. A search that carries a large or structured filter is the usual use. Set the body with `Given the request body is:` before the step, as the verbs example does. A spec that declares the search as an OpenAPI 3.2 `query` operation matches it by method and path, so the coverage report counts it under `QUERY`: see [Operations that carry a body](./openapi.md#operations-that-carry-a-body-query).

### Full URLs

A route that starts with `http://` or `https://` replaces the client's base URL for that request only. When it names another origin (scheme, host or port), the client's credentials are not sent with it; a header the feature sets itself is. The same holds after `the base url is {string}`. A client with `keepCredentials: true` sends them anyway: see [credentials and other origins](../../reference/api/http-client.md#credentials-and-other-origins).

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=absolute-url
Scenario: A full URL replaces the client's base URL
  When I GET /health
  And I save the response as "service"
  When I GET #(service.data.url)/menu/cortado
  Then the status is 200
  And the response contains:
    | drink | cortado |
```

### Saved responses

`I save the response as` keeps the current response under a name, as many times as you like. Read it back in any later step, in any field that takes a placeholder: `#(order.data.id)` for the body, `#(order.status)` for the status and `#(order.headers.content-type)` for a header. The names `uuid`, `now`, `table`, `docString`, `env` and `response` are taken.

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=saved
Scenario: Reading a saved response later
  Given the request body is:
    """json
    { "drink": "latte" }
    """
  When I POST /orders
  And I save the response as "order"
  Given the header "x-order-id" is "#(order.data.id)"
  And the header "x-order-status" is "#(order.status)"
  And the header "x-order-type" is "#(order.headers.content-type)"
  When I GET /echo
  Then the response contains:
    """json
    {
      "headers": {
        "x-order-id": "#uuid",
        "x-order-status": "201",
        "x-order-type": "application/json"
      }
    }
    """
```

### Functions

A placeholder can call a function: a name, and the values it works on in brackets. `#(base64(json(first.data)))` is the body of a saved response, as JSON text, as base64. Calls nest, and a value can be a path, a number (`42`) or text in single quotes (`'flat white'`; write `\'` for a quote in it). A call can be followed by a path, to read inside what it makes: `#(parseJson(decodeBase64(echoed.data.body.order)).quantity)`. There are no operators and no conditions, only named functions applied to values, so a reader needs no language to read one.

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=functions
Scenario: Encoding a value with a function
  Given the header "x-credential" is "#(base64('barista:espresso1'))"
  And the query parameter "price" is "#(cents('4.5'))"
  And the request body is:
    """json
    {
      "order": "#(base64(json(file('latte-order.json'))))",
      "note": "#(urlencode('flat white & oat milk'))"
    }
    """
  When I POST /echo
  Then the response contains:
    """json
    {
      "headers": { "x-credential": "YmFyaXN0YTplc3ByZXNzbzE=" },
      "query": { "price": "450" },
      "body": {
        "order": "eyJkcmluayI6ImxhdHRlIiwicXVhbnRpdHkiOjIsInNpemUiOiIxMm96Iiwic2hvdHMiOjJ9",
        "note": "flat%20white%20%26%20oat%20milk"
      }
    }
    """

Scenario: Reading a value back out of an encoded field
  Given the request body is:
    """json
    { "order": "#(base64(json(file('latte-order.json'))))" }
    """
  When I POST /echo
  And I save the response as "echoed"
  Given the query parameter "quantity" is "#(parseJson(decodeBase64(echoed.data.body.order)).quantity)"
  When I GET /echo
  Then the response contains:
    """json
    { "query": { "quantity": "2" } }
    """

Scenario: A body that a function makes is sent as the text it is
  Given the header "content-type" is "text/plain"
  And the request body is:
    """
    #(base64url(json(file('latte-order.json'))))
    """
  When I POST /echo
  Then the response contains:
    """json
    { "body": "eyJkcmluayI6ImxhdHRlIiwicXVhbnRpdHkiOjIsInNpemUiOiIxMm96Iiwic2hvdHMiOjJ9" }
    """
```

These are the functions the package ships. A feature reads the same in every project, so none of the names can be declared again.

| Function | Does | Notes |
| --- | --- | --- |
| `json(x)` | Compact JSON text of a value | The usual inner step of an encoded field. |
| `parseJson(text)` | The value that JSON text holds | [AM4510](../../reference/technical/error-codes.md#am4510) when it is not JSON, with how the text starts. |
| `base64(x)` | Text (as UTF-8) or bytes, as base64 | An object is refused: write `base64(json(x))`, so what is encoded is never a guess. |
| `base64url(x)` | The same, in the URL-safe alphabet with no padding | JWT segments, cursors. |
| `decodeBase64(text)` | Base64 text, in either alphabet, as text | Bytes that are not UTF-8 text are refused, with their length. |
| `urlencode(x)` | `encodeURIComponent` of the text | |
| `gzip(x)` | Text or bytes, as gzipped bytes | `base64(gzip(json(x)))` composes. |
| `file('name.json')` | A payload file, read the way `Given the request body is the file` reads it | Relative to the payload folder; it cannot leave it. A `.json` file is parsed. Its own placeholders are filled in, and a file that includes itself is [AM4510](../../reference/technical/error-codes.md#am4510). |

How a value comes out of a call:

- **A whole placeholder keeps the type of what the call makes.** `"#(parseJson(text))"` is an object, and `"#(gzip(text))"` is bytes. Inside longer text the value is written as text, and bytes there are an error ([AM4510](../../reference/technical/error-codes.md#am4510)) that says to wrap them in `base64(...)`.
- **A body that is text or bytes is sent as it is.** A string, such as the base64 above, and the bytes of `gzip` go out exactly as they are, with no JSON encoding and no `content-type` of their own: set the header yourself when the service expects one. An object is still sent as JSON.
- **A secret that goes through a function stays masked.** When a function is given a value that is masked in output (a `.secret()` key of the env, a token you registered), the text it makes is masked too, under the name of the call: `‹base64(json(env.CAFE_TOKEN))›`. That holds through every call of a chain, and through an object or bytes in between.
- **A function that cannot work on its value is [AM4510](../../reference/technical/error-codes.md#am4510)**, naming the function, the placeholder and what it was given. A name that no function has is [AM4502](../../reference/technical/error-codes.md#am4502) with the nearest name, and so is a call that is never closed. Before, `#(base64(x))` was sent as that text; now it is a call.

Your own functions go in the `functions` option of the pack: one line in the `with` call the suite already has. A function is synchronous and pure, and takes the values of its arguments. Anything that waits belongs in a fixture or a step: a function that answers with a promise is [AM4510](../../reference/technical/error-codes.md#am4510), and its type says so.

```ts title="src/groups/api/technical/node.ts" file=examples/suite-tree-cafe/src/groups/api/technical/node.ts region=functions
/** Functions a placeholder may call besides the built-ins: `#(cents('4.5'))` is `450`. */
const functions = { cents: (amount: unknown) => Math.round(Number(amount) * 100) };
```

### Unique values

`#(unique)` and `#(uniqueInt)` are placeholders that make a value no other call of the run makes, so a scenario can create an order, a customer or a reference that cannot already exist. They are the scenario's [`unique.id()` and `unique.int()`](../steps-and-data/unique-test-data.md), written in a feature:

```gherkin title="a feature of your own" file=none reason="shows the placeholders; the example suite does not use them"
Scenario: Two requests that mean the same order
  Given the request body is:
    """json
    { "reference": "#(unique('order'))", "table": "#(uniqueInt('table'))" }
    """
  When I POST /orders
  And I POST /orders
  Then the status is 409
```

- **Without a name, each is new.** `#(unique)` written twice in a scenario is two ids.
- **With a name, it is one value for the scenario.** `#(unique('order'))` is the same id wherever it is written in the scenario, and a different one in the next scenario. A name is one text in quotes; a call with a number, a path or two names is [AM4502](../../reference/technical/error-codes.md#am4502), and so is a path after the placeholder.
- **The names are reserved.** `unique` and `uniqueInt` cannot be declared in `functions`, nor used as the name of a saved response ([AM4501](../../reference/technical/error-codes.md#am4501)).
- **They need the scenario's `unique`.** A step pack attached to a world that has no `unique` member (a hook's world) refuses the placeholder with [AM4503](../../reference/technical/error-codes.md#am4503).

### Statuses

`Then the status is` takes a code, a code in quotes, a reason name, or a class. A reason name ignores case, spaces and punctuation, so `"Not Found"` and `"not_found"` are the same:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=statuses
Scenario: Four ways to say what the status is
  When I GET /orders/#(uuid)
  Then the status is 404
  And the status is "404"
  And the status is "Not Found"
  And the status is "not_found"
  And the status is "4xx"
```

### `matches` and `contains`

`the response matches:` is the whole body: every key has to be there, in an array the order and the length count. `the response contains:` is a part of it, at any depth. Each takes a doc string or a two-column table, and the table's cells are text, so a number or a boolean goes in a doc string:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=contains-matches
Scenario: Matches is the whole body, contains is part of it
  When I GET /menu/latte
  Then the response contains:
    | drink | latte |
  And the response matches:
    """json
    {
      "drink": "latte",
      "price": 4,
      "path": "/menu/latte",
      "key": "#ignore"
    }
    """
```

### A body that is one value

Against a JSON response, a check reads a doc string as JSON when it is valid JSON, so `true`, `false`, `null`, a number, a quoted string, an object and an array all mean the value they say, with no tag. The café answers `true` or `false` to `GET /available/<drink>`, and the doc string is the boolean:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=one-value
Scenario: A body that is one value
  When I GET /available/latte
  Then the response matches:
    """
    true
    """
  When I GET /available/mocha
  Then the response matches:
    """
    false
    """
```

Text that is not valid JSON is compared as text. A doc string tagged with another media type (`"""text`) is always text, and one tagged `json` has to be valid JSON. A doc string that opens with `{` or `[` has to be valid JSON, tagged or not.

The response decides the rest. Against a text response (`text/plain`, `text/html`, XML, or no type), an untagged doc string is the text it says: `true` is the text `true`, and a `text/plain` body `true` passes. A JSON payload in a doc string (one that opens with `{` or `[`, or is tagged `json`) still reads as JSON, and fails against a text body with the message that says the body is text. When a doc string read as text fails against a JSON body, the failure says so, and says to tag it `json`; when one read as JSON fails against a text body, it says the body is text, and says to tag the doc string `text`, or to write a JSON string in quotes.

:::note Only checks read an untagged doc string this way
`Given the request body is:` sends an untagged doc string as written, so `true` is the text `true` and `42` is the text `42`; tag it `json` to send the value. Before, a check compared an untagged `true` with the text `true`, so a JSON `true` needed a `json` tag; that tag can go now. A text response is still compared as text, so a feature that checks one needs no change.
:::

### A body that is not JSON

The checks above compare JSON. The client reads a response body by its `Content-Type`: a JSON type is parsed, `text/*` and XML are text, and anything else (an image, a PDF) is bytes. So a doc string or a table is compared with a parsed body, and a body that is not JSON fails with a message that says so, not with a diff of an object against a string:

```gherkin title="a feature of your own" file=none reason="shows a failing check against a page; the cafe has no HTML route"
Scenario: Reading the docs page
  When I GET /docs
  Then the response contains:
    """json
    { "title": "Cafe API" }
    """
```

```text
✗ Then the response contains:
  EnsureError: response 'the response' body must contain expected values
  the response body is text (text/html), not JSON, so it cannot be compared with a JSON payload. If the server sends JSON under the wrong content type, call .parseAs("json") on the client.

  'the response', made by: I GET /docs
    → GET http://127.0.0.1:55522/docs
    ← 200 OK   12 ms
      <!doctype html><html><head><title>Cafe API</title></head>...
```

What a check can do with each kind of body:

- **JSON** (`application/json`, any `+json` type): `matches` and `contains` as above.
- **Text** (`text/plain`, `text/csv`, `text/html`, XML): a doc string that is plain text (untagged and not starting with `{` or `[`) is compared with the text. `the response matches:` is the whole text, and `the response contains:` checks that the text holds yours. A text body is never turned into a number or a boolean, so a `text/plain` `123` is `"123"`.
- **Bytes** (`image/png`, `application/pdf`, `application/octet-stream`): no payload can be compared with them, and the failure says how large the body was and what its type was (`3 bytes of image/png`). Check the status and the headers (`the response header "content-type" is "image/png"`), or write a hand-made step that reads `httpSteps.state.response.get().data`, which is a `Uint8Array`.

A server that sends JSON with the wrong `Content-Type` (`text/plain`, or `application/octet-stream`) is fixed on the client, not in the step: `parseAs: "json"` in the `httpClient(...)` options reads every body as JSON, or `.parseAs("json")` on one request does for that request. See [Reading the body: by Content-Type](../../reference/api/http-client.md#reading-the-body-by-content-type).

### Markers

A `#` marker in an expected value stands for a kind of value. This scenario uses six of them. The [mapped steps page](./mapped-http-steps.md#4-fuzzy-markers-is-values) lists them all, with the arrays and the schemas.

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=markers
Scenario: Fuzzy markers in a body and in a table
  When I GET /menu/latte
  Then the response contains:
    """json
    {
      "drink": "#toBeOnTheMenu",
      "price": "#number",
      "path": "#regex ^/menu/",
      "key": "#notnull",
      "note": "#notpresent",
      "extra": "##string"
    }
    """
  And the response contains:
    | drink | #string  |
    | path  | #present |
```

| Marker | Accepts |
| --- | --- |
| `#string`, `#number`, `#boolean` | a value of that type |
| `#uuid`, `#email`, `#url` | a string in that format |
| `#regex <pattern>` | a string that matches the pattern |
| `#ignore` | any value, or none |
| `#notnull` | any value but `null` |
| `#present`, `#notpresent` | a key that exists (even as `null`), or one that does not |
| `##string` | no value, `null`, or a string (the same with any marker after `##`) |
| `#toBeOnTheMenu` | whatever a matcher of that name on the node accepts |

### Response headers

`Then the response header` finds a header by name without regard to case. Its value is a literal, a `#regex`, or `#present` and `#notpresent`:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=header-checks
Scenario: Checking a response header
  When I GET /health
  Then the response header "Content-Type" is "application/json"
  And the response header "content-type" is "#regex json$"
  And the response header "x-powered-by" is "#notpresent"
  And the response header "date" is "#present"
```

### The request draft

The steps that set a header, a query parameter or a body (`Given the header`, `Given the query parameter` and the rest) fill in a draft of the next request. The next verb step sends it and empties it, even when the call fails. The base URL is not in the draft and stays for the scenario. So the second request here has no `x-trace`:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=draft
Scenario: A header is for the next request only
  Given the header "x-trace" is "tour-draft"
  When I GET /echo
  Then the response contains:
    """json
    { "headers": { "x-trace": "tour-draft" } }
    """
  When I GET /echo
  Then the response contains:
    """json
    { "headers": { "x-trace": "#notpresent" } }
    """
```

That is why the Background of a feature is a poor place for a header: it would reach only the first request. A header that every request needs belongs on the client, as in [step 1](#1-attach-the-steps-and-give-them-a-client).

### Outcome steps

`httpOutcomeSteps` adds the six `Then my "..." request succeeded` and `failed` steps, which check a response by name. The name of a technical pack's response is `the response`, or the `responsePhrase` you gave it:

```gherkin title="src/groups/api/technical/tour.feature" file=examples/suite-tree-cafe/src/groups/api/technical/tour.feature region=outcomes
Scenario: The outcome steps work on the saved response too
  When I GET /orders/#(uuid)
  Then my "orders response" request failed
  And my "orders response" request failed with "Not Found"
  When I GET /health
  Then my "orders response" request succeeded
```

Below 400 is a success and 400 and above is a failure. A step whose verb and status disagree is refused with [AM4506](../../reference/technical/error-codes.md#am4506). The [mapped steps page](./mapped-http-steps.md#5-generic-outcomes-httpoutcomesteps-and-migration-aid) has the details.

## Customise the steps

`httpSteps.with(...)` makes a pack with its own settings. It takes these options, each of which is optional:

| Option | Means |
| --- | --- |
| `http` | The name of the client fixture the steps use. The default is `http`. |
| `space` | `"app"` or `"top"`: where that client is looked up, when it is not on the node. |
| `payloadDir` | Where `Given the request body is the file` looks, relative to the project root. |
| `fields` | Names for fields in check tables: `{ "response error": "error" }` makes `response error` the `error` field. |
| `schemas` | Standard Schema validators for `#schema Name` markers. |
| `responsePhrase` | The name of the pack's response in messages, and for `httpOutcomeSteps`. |
| `functions` | Functions a placeholder may call besides the [built-ins](#functions): `{ cents: (amount) => Math.round(Number(amount) * 100) }`. |
| `name` | The name of the pack in `autometa steps` and in messages. |

The `with` call in step 1 sets five of them. Each call makes a new pack, and the one it was made from is unchanged. A pack that is attached to a parent node and one attached to its child need different `name` and `responsePhrase` values when both are in the node chain, or the two responses share a phrase ([AM2529](../../reference/technical/error-codes.md#am2529)). A key the pack does not take is [AM4501](../../reference/technical/error-codes.md#am4501), with the nearest key it could mean. [The reference](../../reference/api/http-steps.md) lists the options and the text of each built-in step.

## Related

- [Coming from Karate](../../migrating/coming-from-karate.md): the same suite in Karate, and the keyword map.
- [Map business phrases to HTTP calls](./mapped-http-steps.md): the mapped way, with features in business language.
- [HTTP step declarations and built-in steps](../../reference/api/http-steps.md): every step text and option.
- [The HTTP client](../../reference/api/http-client.md): the client these steps run through.
