---
title: "Call the API: the http fixture"
sidebar_label: "6 Call the API: the http fixture"
description: "Give the suite an HTTP client as a fixture, call the café's menu with it, and see what a call leaves in the report."
slug: /guide/call-the-api
---

# Call the API: the http fixture

By the end of this chapter a step asks the café for its menu through an HTTP client the root provides, and every call is recorded in the report with the café's key masked.

## A client the whole suite shares

A **fixture** is something a step needs that Autometa builds for it: a client, a connection, a page. You declare it once, on the node that owns it, and every step of that node and the nodes below it finds it on the world by its name. The HTTP client is a fixture that comes ready made. `httpClient` takes the client's settings, and the fixture is called `http`.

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

Four things in this block belong to later chapters, and you can copy them from the example now:

- `app.cafe.url` is the address of the café the project starts itself. The fixture that starts it is in `src/suite.ts` of the example, and chapter 9 explains it.
- `{ scope: "worker" }` says how long the client lasts. Chapter 9 covers scopes.
- `spec: "cafe"` gives the client the café's OpenAPI document by name. The config registers it as `openapi.specs.cafe`, with `openapi.json` as its source, so the client reads the file from the project's folder on every host and each call is named by the operation it belongs to. Chapter 12 uses that. A step file that needs the file itself reads it with `fromProject("openapi.json")`, the same folder, [on every host](../../how-to/project/read-a-project-file.md).
- `capture: true` attaches a text rendering of each call to its step. A little further down, you see one.

`httpClient` comes from `@autometa/autometa`, like everything else you have imported so far, so nothing more is installed. The fixtures go in the `fixtures` function of `defineSuite`, which [Fixtures and scopes](./fixtures-and-scopes.md) shows whole.

## Read the menu

A step reads `http` from its world and builds a request by chaining. `route` adds the path segments, `returns<T>()` says what the body is, and `get()` sends the request and gives back the response.

```ts title="src/steps/menu.steps.ts" file=examples/cafe-guide/src/steps/menu.steps.ts region=menu-call-step
// A step that calls the café: `http` is a fixture of the root, and it arrives with the world.
Then("the café's menu lists {int} drinks", async (count: number, { http, ensure }) => {
  const menu = await http.route("menu").returns<{ drink: string; price: number }[]>().get();
  ensure(menu.status).toBe(200);
  ensure(menu.data).toHaveLength(count);
});
```

The response has a `status` and a `data`. `returns<T>()` types `data` as a `T`: it is a cast you can see, and it checks nothing at run time. The feature says only what the business cares about.

```gherkin title="src/features/published-menu.feature" file=examples/cafe-guide/src/features/published-menu.feature
Feature: The published menu

  Scenario: The café publishes its menu
    Then the café's menu lists 3 drinks
```

The route, the status and the length of an array are in the step, and the scenario reads as the café's behaviour. This is why the step is a function: a change to the API changes one step, not every feature that reads the menu.

## Place an order

An order is a `POST` with a body, and `data()` sets the body. The step that places one starts with this line, and chapter 8 completes the step by keeping the response for the steps after it.

```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-request
const response = await http.route("orders").data({ drink: name }).returns<OrderReply>().post();
```

`OrderReply` is what the café answers to an order. It sits in `src/suite.ts`, so that every step file can import it.

```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=order-reply
/** What the café answers to `POST /orders`. */
export interface OrderReply {
  readonly id: string;
  readonly drink: Drink;
  readonly quantity: number;
  readonly customer: string;
  readonly status: string;
  readonly total: number;
}
```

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
- A step that reads the menu, and the request a step makes to place an order.
- A rule for where requests are made: in steps, through the fixture.
- A record of every call, with the secret masked.

## Next

[Assert with ensure](./assert-with-ensure.md) looks at how a step says what it expects, and adds a matcher for the menu.
