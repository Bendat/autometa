---
title: "Coming from Karate"
description: "The same API test in Karate and in Autometa, side by side, and what each Karate keyword becomes."
slug: /how-to/http-and-apis/coming-from-karate
---

# Coming from Karate

This page is for you if you write API tests in Karate and want to know how the same test looks in Autometa. It puts three scenarios side by side, then maps each Karate keyword to what Autometa has for it. The Autometa side is the suite of [Technical HTTP steps](./technical-http-steps.md), which runs in the café example.

## The same test twice

Both suites test an orders service: they place an order, read it, change it, price three drinks and ask for an order that does not exist. The base URL, the `api-key` and the bearer token are set once in Karate's `karate-config.js` and `Background`, and once on the client in Autometa (see [step 1 of the technical steps](./technical-http-steps.md#1-attach-the-steps-and-give-them-a-client)).

### Background

Karate puts the base URL, the sign-in and the first request in the Background. In Autometa the base URL, the token and the headers every request needs are on the client. A header in a Background reaches only the first request, because the steps that set a header, a query parameter or a body fill in a draft that the next request empties. The Background keeps what is per scenario: the order.

```gherkin title="orders.feature (Karate)" file=none reason="Karate and snippets, not a file of the example"
Background:
  * url baseUrl
  * def auth = callonce read('classpath:sign-in.feature')
  * header Authorization = 'Bearer ' + auth.token
  * header Accept = 'application/json'
  * path 'orders'
  * request read('payloads/latte-order.json')
  * method post
  * status 201
  * def placed = response
```

```gherkin title="src/groups/api/technical/orders-api.feature" file=examples/suite-tree-cafe/src/groups/api/technical/orders-api.feature region=background
Background:
  Given the request body is the file "latte-order.json"
  When I POST /orders
  Then the status is 201
  And I save the response as "placed"
```

### Read, with a match

Karate's `match response ==` is `the response matches:`. The markers are the same: `#uuid`, `#number`, `#ignore`, `#regex`, `#present`, `#notpresent`. A custom check, which Karate writes as a function or a schema, is a matcher you declare with `defineMatcher` and use as `#toBeOnTheMenu`.

```gherkin title="orders.feature (Karate)" file=none reason="Karate and snippets, not a file of the example"
Scenario: Reading the order back
  Given path 'orders', placed.id
  When method get
  Then status 200
  And match header content-type contains 'application/json'
  And match response ==
  """
  {
    id: '#uuid', drink: '#string', quantity: 2, size: '12oz', shots: 2,
    status: 'queued', total: '#number', path: '#string', key: '#ignore'
  }
  """
```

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

### Update, with `contains` and a saved response

`match response contains` is `the response contains:`. `* def changed = response` is `I save the response as "changed"`, and a later step reads it as `#(changed.data.id)` instead of `changed.id`.

```gherkin title="orders.feature (Karate)" file=none reason="Karate and snippets, not a file of the example"
Scenario: Changing the order, then reading it back
  Given path 'orders', placed.id
  And request { drink: 'cortado', quantity: 3, size: '16oz' }
  When method put
  Then status 200
  And match response contains { drink: 'cortado', size: '16oz', status: 'queued' }
  * def changed = response
  Given path 'orders', changed.id
  When method get
  Then match response contains { quantity: 3, total: 12, shots: 1 }
```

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

### Examples and errors

A Scenario Outline is the same in both. An error case is a response with a status and a body: Karate's `match response.error == 'order not found'` is a row of a table in `the response contains:`.

```gherkin title="orders.feature (Karate)" file=none reason="Karate and snippets, not a file of the example"
Scenario Outline: Pricing <drink> by the cup
  Given path 'orders'
  And request { drink: '<drink>', quantity: <quantity> }
  When method post
  Then status 201
  And match response contains { drink: '<drink>', total: <total> }

  Examples:
    | drink    | quantity | total |
    | espresso | 1        | 3     |
    | latte    | 2        | 8     |
    | cortado  | 3        | 12    |

Scenario: An order nobody placed is a 404
  Given path 'orders', java.util.UUID.randomUUID()
  When method get
  Then status 404
  And match response.error == 'order not found'
```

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

## What each Karate keyword becomes

| Karate | Autometa |
| --- | --- |
| `* url baseUrl` | The client's base URL, set from the environment where the client is declared. `Given the base url is` replaces it for one scenario. |
| `* path 'orders', id` | The route in the verb step: `When I GET /orders/#(placed.data.id)`. |
| `* param drink = 'latte'` | `Given the query parameter "drink" is "latte"`, or `?drink=latte` in the route. |
| `* header X-Trace = 'a'` | `Given the header "X-Trace" is "a"` for the next request. For every request, a header on the client. |
| `* request { ... }` | `Given the request body is:` with a doc string. |
| `* request read('file.json')` | `Given the request body is the file "file.json"`, relative to `payloadDir`. |
| `* set body.drink = 'flat white'`, `* remove body.size` | A row of `Given the request body is the file "file.json" with:` for each: `drink` and `flat white`, and `size` and `#notpresent`. A `#null` value sends `null`. See [null, absent and the overlay step](./technical-http-steps.md#null-absent-and-the-overlay-step). |
| `* method get` | `When I GET /route`. There is a step for each verb. |
| `* status 200` | `Then the status is 200`. It also takes a reason name (`"OK"`) and a class (`"2xx"`). |
| `* def x = response` | `And I save the response as "x"`, read later as `#(x.data.id)`, `#(x.status)` or `#(x.headers.name)`. |
| `* def x = read('file.json')` | A payload file, with its placeholders filled in as it is read. |
| `match response == { ... }` | `Then the response matches:` |
| `match response contains { ... }` | `Then the response contains:` |
| `match header content-type contains 'json'` | `Then the response header "content-type" is "#regex json"` |
| `#string`, `#number`, `#uuid`, `#ignore`, `#regex`, `#present`, `#notpresent` | The same markers. `##string` is the optional form. |
| `call read('login.feature')` in a `Background` | A fixture for the value (a token), or a header on the client. |
| `callonce` (once per feature file) | A fixture with `scope: "feature"`. |
| `karate.callSingle()` (once per run) | A fixture with `scope: "run"`, on the standalone runtime; see below. |
| `call read('create-user.feature') users` (a loop) | A Scenario Outline, one row for each item. |
| `Examples:` read from a file | Not in the steps: write the rows in the `Examples:` table. |
| `karate-config.js`, `karate.env` | The environment: `defineEnv`, a `.env` file for each profile, and `--env`. |

### `def` and `call`

Karate keeps what you `def` in variables that every later line can read. Autometa keeps a response under a name with `I save the response as`, and a value that several scenarios need in a fixture. A `call` of another feature has no step that runs other steps, on purpose: each use of `call` becomes one of three things. The value it computes is a fixture. The request it makes is a phrase that can follow `Given` or `When` and makes one call, or a hand-written step. Both are in [Map business phrases to HTTP calls](./mapped-http-steps.md).

### `callonce`

`callonce` runs a feature the first time a file needs it and keeps its result for that file. That is a feature-scoped fixture. The one in the café's `technical` module signs the barista in:

```ts title="src/groups/api/technical/node.ts" file=examples/suite-tree-cafe/src/groups/api/technical/node.ts region=token
// Signs in once for each feature file (Karate's callonce) and keeps the token for its scenarios.
token: fixture(
  async ({ env, app }) => {
    const signIn = HTTP.create({ baseUrl: env.CAFE_URL ?? app.stub.url, headers: { "api-key": env.CAFE_API_KEY } });
    const signedIn = await signIn.route("auth", "tokens").data({ user: "maya" }).returns<{ token: string }>().post();
    // A token is a credential the env does not declare: register it, so output and reports show ‹BARISTA_TOKEN›.
    registerSecrets({ BARISTA_TOKEN: signedIn.data.token });
    return signedIn.data.token;
  },
  { scope: "feature" }
),
```

`app.token` reads it in any fixture or step of the module. It is built on the first read in a feature file, and a second file builds its own. The [suite tree guide](../../guide/suite-tree.md#fixtures) has the scopes and their teardown order.

### `callSingle`

`karate.callSingle()` runs once for the whole run, whichever file asks first. That is a `run` fixture, which the standalone runtime builds once for the whole run, and shares with every worker as data:

```ts title="src/suite.ts" file=none reason="Karate and snippets, not a file of the example"
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({
  fixtures({ fixture }) {
    return {
      // Built once for the run, on the first read.
      menu: fixture(async () => ({ seededAt: new Date().toISOString() }), { scope: "run" }),
    };
  },
});
```

On the standalone runtime that works today. Vitest and Playwright get the same fixture in 1.0, and Jest after them. Until your host has it, setup that must run once per run is the host's global setup: [Start the services a run needs](../running/services-for-a-run.md) shows both.

### Examples from files

Karate's dynamic Scenario Outline reads its rows from a JSON or CSV file. The technical steps have nothing for that: write the rows in the feature's `Examples:` table, which keeps them in the file a reader opens.

## Related

- [Technical HTTP steps](./technical-http-steps.md): the full suite, and each step on its own.
- [HTTP step declarations and built-in steps](../../reference/api/http-steps.md): every step text.
- [Map business phrases to HTTP calls](./mapped-http-steps.md): where Karate's reusable flows go.
