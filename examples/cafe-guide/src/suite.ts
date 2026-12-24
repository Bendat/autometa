import { assertionChecks, defineEnv, defineMatcher, defineParameterType, defineSuite, e, httpChecks, httpClient, response, type HTTPResponse } from "@autometa/autometa";
import { startCafeApi } from "./cafe-api/server";
import { Tab } from "./lib/tab";
import { DRINKS, isDrink, type Drink } from "./menu";

// #region drink-type
/** `{drink}` in a step's text: one of the drinks the café sells, handed to the step as a `Drink`. */
const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(DRINKS.join("|")),
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});
// #endregion

// #region matcher
/** `ensure(name).toBeOnTheMenu()`, and `is.toBeOnTheMenu()` inside an object or a list. */
const toBeOnTheMenu = defineMatcher({
  // What a failure calls the value, in place of `value`.
  subject: "the drink",
  check: (actual: string) => ({
    pass: isDrink(actual),
    message: (negated) => `"${actual}" is ${negated ? "" : "not "}on the menu (${DRINKS.join(", ")})`,
    actual,
  }),
});
// #endregion

// #region domain-matcher
/** `ensure(reply).toBeAQueuedOrderFor("latte")`: the café accepted the order, and it is waiting to be made. */
const toBeAQueuedOrderFor = defineMatcher({
  subject: "the order",
  check: (actual: HTTPResponse<OrderReply>, name: Drink) => {
    // The same checks as `toHaveStatus` and `toMatchObject`, so a failure reads as theirs do.
    const accepted = httpChecks.toHaveStatus(actual, 201);
    if (!accepted.pass) return accepted;
    return assertionChecks.toMatchObject(actual.data, { drink: name, status: "queued" });
  },
});
// #endregion

// #region env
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
// #endregion

// #region order-reply
/** What the café answers to `POST /orders`. */
export interface OrderReply {
  readonly id: string;
  readonly drink: Drink;
  readonly quantity: number;
  readonly customer: string;
  readonly status: string;
  readonly total: number;
}
// #endregion

// #region root
/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node, and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu, toBeAQueuedOrderFor } },
  // #region state
  // What a scenario remembers, named the way the business names it: the answer to the order it placed.
  state: { order: response<HTTPResponse<OrderReply>>("Place Order") },
  // #endregion
  // #region fixtures
  fixtures({ fixture, layers }) {
    return layers(
      {
        // #region cafe-fixture
        // The café's API, started once per worker and stopped when the worker ends.
        cafe: fixture(
          async ({ env, cleanup }) => {
            const api = await startCafeApi({ apiKey: env.CAFE_API_KEY });
            cleanup.add("stop the café API", () => api.close());
            return api;
          },
          { scope: "worker" }
        ),
        // #endregion
        // #region tab-fixture
        // A new tab for each scenario: what the customer in it has put on it.
        tab: fixture(() => new Tab(), { scope: "scenario" }),
        // #endregion
      },
      {
        // #region http-fixture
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
        // #endregion
      }
    );
  },
  // #endregion
});
// #endregion

// #region exports
export const { Given, When, Then, Before, After, BeforeAll, tableOf, docStringOf } = root;
// #endregion
