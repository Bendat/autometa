---
title: "Call the API: the http fixture"
sidebar_label: "7 Call the API: the http fixture"
description: "Give the suite an HTTP client as a fixture, call the café's menu with it, and see what a call leaves in the report."
slug: /guide/call-the-api
---

# Call the API: the http fixture

By the end of this chapter a step asks the café for its menu through an HTTP client the root provides, and every call is recorded in the report with the café's key masked.

## A client the whole suite shares

The HTTP client is a fixture that comes ready made, and every step of the root and of the nodes below it finds it on the world. `httpClient` takes the client's settings, and the fixture is called `http`.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=http-fixture
// The HTTP client. Its base URL and header come from `env`, so the same suite runs against
// a deployment. It takes the café's OpenAPI document by the name the config gives it
// (`openapi.specs.cafe`), so each call is named by the operation it belongs to. It has the
// worker's scope, so a hook that runs once per worker, like `BeforeAll`, reads it as a step does.
http: httpClient(
  ({ env, app }) => ({
    baseUrl: env.CAFE_URL ?? app.cafe.url,
    headers: { "api-key": env.CAFE_API_KEY },
    spec: "cafe",
    capture: true,
  }),
  { scope: "worker" }
),
```

The settings are a function of the world, so they read `env`: the base URL is `CAFE_URL` when you set one, and the address of the café the project starts when you do not. The key is sent as a header on every call. Both come from chapter 5's environment, so the same suite runs against your laptop or a deployed café without a line changed.

The rest of the block:

- `app.cafe.url` is the address of the café that chapter 6's `cafe` fixture starts. `http` reads another fixture, so it goes in the layer after it.
- `{ scope: "worker" }` says how long the client lasts, as for the café.
- `capture: true` attaches a text rendering of each call to its step. A little further down, you see one.
- `spec: "cafe"` gives the client the café's OpenAPI document by name, so each call is named by the operation it belongs to. Chapter 13 uses that.

`httpClient` comes from `@autometa/autometa`, like everything else you have imported so far, so nothing more is installed.

<details>
<summary><code>src/suite.ts</code> at the end of this chapter</summary>

```ts title="src/suite.ts" file=examples/cafe-guide/integration/stages/http-client/src/suite.ts
import { defineEnv, defineParameterType, defineSuite, e, httpClient } from "@autometa/autometa";
import { startCafeApi } from "./cafe-api/server";
import { Tab } from "./lib/tab";
import { DRINKS, isDrink, type Drink } from "./menu";

/** `{drink}` in a step's text: one of the drinks the café sells, handed to the step as a `Drink`. */
const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(DRINKS.join("|")),
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});

/**
 * What the café reads from its environment. The values come from `.env` (committed, with demo values), then
 * `.env.<profile>`, `.env.local` (never committed) and the process environment.
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // Unset, the scenarios call the café the worker started (see the `cafe` fixture).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
});

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node, and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
  fixtures({ fixture, layers }) {
    return layers(
      {
        // The café's API, started once per worker and stopped when the worker ends.
        cafe: fixture(
          async ({ env, cleanup }) => {
            const api = await startCafeApi({ apiKey: env.CAFE_API_KEY });
            cleanup.add("stop the café API", () => api.close());
            return api;
          },
          { scope: "worker" }
        ),
        // A new tab for each scenario: what the customer in it has put on it.
        tab: fixture(() => new Tab(), { scope: "scenario" }),
      },
      {
        // The HTTP client. Its base URL and header come from `env`, so the same suite runs against
        // a deployment. It takes the café's OpenAPI document by the name the config gives it
        // (`openapi.specs.cafe`), so each call is named by the operation it belongs to. It has the
        // worker's scope, so a hook that runs once per worker, like `BeforeAll`, reads it as a step does.
        http: httpClient(
          ({ env, app }) => ({
            baseUrl: env.CAFE_URL ?? app.cafe.url,
            headers: { "api-key": env.CAFE_API_KEY },
            spec: "cafe",
            capture: true,
          }),
          { scope: "worker" }
        ),
      }
    );
  },
});

export const { Given, When, Then, tableOf, docStringOf } = root;
```

</details>

## Give the client the café's description

`spec: "cafe"` is a name, and the config says what it stands for:

```ts title="autometa.config.ts" file=examples/cafe-guide/autometa.config.ts region=config-openapi
// The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
openapi: { specs: { cafe: { source: "openapi.json" } } },
```

<details>
<summary><code>autometa.config.ts</code> at the end of this chapter</summary>

```ts title="autometa.config.ts" file=examples/cafe-guide/integration/stages/http-client/autometa.config.ts
import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    roots: {
      features: ["src/features"],
      steps: ["src/suite.ts", "src/steps/**/*.ts"],
    },
    // The café's OpenAPI document, by the name a client asks for it with (`spec: "cafe"`).
    openapi: { specs: { cafe: { source: "openapi.json" } } },
  },
  // `-e ci` reads `.env.ci` on top of `.env`.
  environments: {
    ci: {},
  },
});
```

</details>

`source` is a file in the project's folder, which the client reads on every host. A step file that needs the file itself reads it with `fromProject("openapi.json")`, [on every host](../../how-to/project/read-a-project-file.md). Save the café's OpenAPI document as `openapi.json`:

<details>
<summary><code>openapi.json</code></summary>

```json title="openapi.json" file=examples/cafe-guide/openapi.json
{
  "openapi": "3.1.0",
  "info": {
    "title": "Corner Cafe API",
    "version": "1.0.0"
  },
  "servers": [
    {
      "url": "http://127.0.0.1:4010"
    }
  ],
  "paths": {
    "/menu": {
      "get": {
        "operationId": "listMenu",
        "summary": "List the drinks and their prices",
        "responses": {
          "200": {
            "description": "The menu.",
            "content": {
              "application/json": {
                "schema": {
                  "type": "array",
                  "items": {
                    "$ref": "#/components/schemas/MenuItem"
                  }
                }
              }
            }
          }
        }
      }
    },
    "/orders": {
      "post": {
        "operationId": "submitOrder",
        "summary": "Order a drink",
        "requestBody": {
          "required": true,
          "content": {
            "application/json": {
              "schema": {
                "$ref": "#/components/schemas/NewOrder"
              }
            }
          }
        },
        "responses": {
          "201": {
            "description": "The order was accepted.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Order"
                }
              }
            }
          },
          "409": {
            "description": "The drink is sold out.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Refusal"
                }
              }
            }
          },
          "501": {
            "description": "The payment is not accepted.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Refusal"
                }
              }
            }
          }
        }
      }
    },
    "/orders/{orderId}": {
      "get": {
        "operationId": "getOrderById",
        "summary": "Read an order",
        "parameters": [
          {
            "name": "orderId",
            "in": "path",
            "required": true,
            "schema": {
              "type": "string",
              "format": "uuid"
            }
          }
        ],
        "responses": {
          "200": {
            "description": "The order.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Order"
                }
              }
            }
          },
          "404": {
            "description": "There is no such order.",
            "content": {
              "application/json": {
                "schema": {
                  "$ref": "#/components/schemas/Refusal"
                }
              }
            }
          }
        }
      }
    }
  },
  "components": {
    "schemas": {
      "MenuItem": {
        "type": "object",
        "required": [
          "drink",
          "price"
        ],
        "properties": {
          "drink": {
            "type": "string"
          },
          "price": {
            "type": "integer"
          }
        }
      },
      "NewOrder": {
        "type": "object",
        "required": [
          "drink"
        ],
        "properties": {
          "drink": {
            "type": "string"
          },
          "quantity": {
            "type": "integer",
            "minimum": 1
          },
          "customer": {
            "type": "string"
          },
          "payment": {
            "type": "string",
            "enum": [
              "card",
              "voucher"
            ]
          }
        }
      },
      "Order": {
        "type": "object",
        "required": [
          "id",
          "drink",
          "quantity",
          "customer",
          "status",
          "total"
        ],
        "properties": {
          "id": {
            "type": "string",
            "format": "uuid"
          },
          "drink": {
            "type": "string"
          },
          "quantity": {
            "type": "integer"
          },
          "customer": {
            "type": "string"
          },
          "status": {
            "type": "string",
            "enum": [
              "queued",
              "preparing",
              "ready"
            ]
          },
          "total": {
            "type": "integer"
          }
        }
      },
      "Refusal": {
        "type": "object",
        "required": [
          "error"
        ],
        "properties": {
          "error": {
            "type": "string"
          },
          "reason": {
            "type": "string"
          }
        }
      }
    }
  }
}
```

</details>

## Read the menu

A step reads `http` from its world and builds a request by chaining. `route` adds the path segments, `returns<T>()` says what the body is, and `get()` sends the request and gives back the response.

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/src/steps/menu.steps.ts region=menu-call-step
// A step that calls the café: `http` is a fixture of the root, and it arrives with the world.
Then("the café's menu lists {int} drinks", async (count: number, { http, ensure }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu).toHaveStatus(200);
  ensure(menu.data).toHaveLength(count);
});
```

The response has a `status` and a `data`, and `toHaveStatus` checks the first: the client brings it to `ensure`, and a failure names the status expected and the one received. `returns<T>()` types `data` as a `T`: it is a cast you can see, and it checks nothing at run time. The feature says only what the business cares about.

```gherkin title="src/features/published-menu.feature" file=examples/cafe-guide/src/features/published-menu.feature
Feature: The published menu

  Scenario: The café publishes its menu
    Then the café's menu lists 3 drinks
```

The route, the status and the length of an array are in the step, and the scenario reads as the café's behaviour. This is why the step is a function: a change to the API changes one step, not every feature that reads the menu.

<details>
<summary><code>src/steps/menu.steps.ts</code> at the end of this chapter</summary>

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/src/steps/menu.steps.ts
import { DRINKS, PRICES } from "../menu";
import { Given, Then, docStringOf, tableOf } from "../suite";

// `{drink}` arrives as a `Drink`, `{int}` as a number, and the world comes last.
Given("the café sells {drink}", (name, { log }) => {
  log(`selling ${name} at ${PRICES[name]}`);
});

Then("{drink} costs {int}", (name, price: number, { ensure }) => {
  ensure(PRICES[name]).toBe(price);
});

// A step declares the table it reads. Each cell is matched like step text, so `price` is a
// number and `drink` a `Drink`.
Then("the board shows these prices:", { table: tableOf({ drink: "drink", price: "int" }) }, ({ table, attach, ensure }) => {
  // The rows go into the report with the step. A name ending in `.json` sets the media type.
  attach("the board.json", table.hashes());
  for (const { drink, price } of table.hashes()) {
    ensure(PRICES[drink]).toBe(price);
  }
});

// A doc string is declared the same way. `content` is the text as written.
Then("the chalkboard names one drink we sell:", { docString: docStringOf() }, ({ docString, ensure }) => {
  const named = DRINKS.filter((drink) => docString.content.includes(drink));
  ensure(named).toHaveLength(1);
});

// A step that calls the café: `http` is a fixture of the root, and it arrives with the world.
Then("the café's menu lists {int} drinks", async (count: number, { http, ensure }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu).toHaveStatus(200);
  ensure(menu.data).toHaveLength(count);
});
```

</details>

## Run it

```bash
pnpm exec autometa run --standalone src/features/published-menu.feature
```

```text title="Output" output=run-published-menu
Feature: The published menu
  ✓ Scenario: The café publishes its menu (5 ms)
Environment: default | Total: 1 | Passed: 1 | Duration: 300 ms
```

The scenario passed, and the café it called was started for the run. Every call went through `http`, so every call is recorded. This is what `capture: true` attached to the step, as the report shows it:

```text title="The call, as the report shows it" output=capture
GET http://127.0.0.1:41873/menu
> api-key: ‹CAFE_API_KEY›

200 OK (5 ms)
< connection: keep-alive
< content-type: application/json
< date: Mon, 14 Dec 2026 12:00:00 GMT
< keep-alive: timeout=5
< transfer-encoding: chunked

[{"drink":"espresso","price":3},{"drink":"latte","price":4},{"drink":"cortado","price":4}]
```

The `api-key` header is `‹CAFE_API_KEY›`, not the key. The value is masked because chapter 5 declared the variable with `.secret()`, and the client masks every secret of the environment in everything it writes: a header, the address, a body. When a step fails, the terminal names the attachment under the step, and the same text is in the report.

## What you have now

- An `http` fixture on the root, built from `env`, that every step can use.
- A step that reads the menu, and the café's OpenAPI document registered with the config.
- A rule for where requests are made: in steps, through the fixture.
- A record of every call, with the secret masked.
- The files `openapi.json` and `src/features/published-menu.feature`.

## Next

[Share values between steps: state](./share-values-with-state.md) places an order and keeps the answer for the steps after it.
