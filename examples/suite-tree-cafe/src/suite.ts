import { scenarioExchanges, type HTTPResponse, httpClient, defineEnv, defineMatcher, defineParameterType, defineSuite, e, slot } from "@autometa/autometa";
import { redact } from "@autometa/autometa/env";
// The types of `page`, `context`, `request` and `browserName` on a scenario's world: the `web` group reads them.
import "@autometa/playwright-loader/world";
import { openDatabase } from "./db";
import { journal } from "./journal";
import { startStub } from "./stub";

/** The drinks the cafe sells: the one list the parameter type, the matcher and the `Drink` type all come from. */
const MENU = ["espresso", "latte", "cortado"] as const;
export type Drink = (typeof MENU)[number];

const onTheMenu: ReadonlySet<string> = new Set(MENU);
const isDrink = (text: string): text is Drink => onTheMenu.has(text);

/** `{drink}` in a step's text: one of the drinks the cafe sells, typed as a `Drink`. */
const drink = defineParameterType({
  name: "drink",
  regexp: new RegExp(MENU.join("|")),
  transformer: (text: string): Drink => {
    if (!isDrink(text)) throw new Error(`"${text}" is not on the menu`);
    return text;
  },
});

/** `ensure(drink).toBeOnTheMenu()`, and `is.toBeOnTheMenu()` inside `toEqual`. */
export const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: onTheMenu.has(actual) }),
});

/**
 * What the cafe reads from its environment. The values come from `.env` (committed, with harmless demo values), then
 * `.env.<profile>`, `.env.local` (never committed), the process, and `--env KEY=VALUE`. A key the root leaves optional
 * is made required by the group that needs it (see `groups/loyalty`).
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  // The cafe's API and the loyalty service. Unset, the scenarios call the stubs a worker starts (`stub.ts`).
  CAFE_URL: e.url().optional(),
  LOYALTY_URL: e.url().optional(),
  // Sent with every call as the `api-key` header. A secret: it is masked wherever the client writes text.
  CAFE_API_KEY: e.string().secret().default("demo-cafe-key-0001"),
  // Optional at the root: only the loyalty group needs the key, and only the gold module needs the card.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
  CAFE_GOLD_CARD: e.string().optional(),
  // Set by `playwright.config.ts`: the `web` group needs Playwright, and is skipped on the other runners.
  CAFE_PLAYWRIGHT: e.string().optional(),
});

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu } },
  // What a scenario remembers: the answer to the last menu call.
  state: { reply: slot<HTTPResponse<MenuReply>>() },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // The stand-in services, started once per worker and stopped when it ends.
        stub: fixture(
          async ({ env, cleanup }) => {
            const stub = await startStub({ apiKey: env.CAFE_API_KEY });
            cleanup.add("stop the stub services", () => stub.close());
            return stub;
          },
          { scope: "worker" }
        ),
        // Opening a database is slow, so each worker opens one and every scenario of the worker shares it. It is closed
        // when the worker ends.
        db: fixture(
          ({ cleanup }) => {
            const database = openDatabase();
            cleanup.add("close the database", () => {
              database.closed = true;
            });
            return database;
          },
          { scope: "worker" }
        ),
      },
      {
        // The HTTP client, a package fixture: it sits at the top of the world (`({ http }) => ...`, not `app.http`), one
        // client per scenario. Base URL and header come from `env`; the ledger records every call through it, and
        // through every client derived from it; `capture` also attaches a rendering of each call, with secrets masked.
        // #region http
        http: httpClient(({ env, app }) => ({
          baseUrl: env.CAFE_URL ?? app.stub.url,
          headers: { "api-key": env.CAFE_API_KEY },
          capture: true,
        })),
        // #endregion http
      }
    );
  },
});

/** What the cafe answers to `GET /menu/<drink>`. */
export interface MenuReply {
  readonly drink: string;
  readonly price: number;
  readonly path: string;
  /** The `api-key` header the stub saw: a secret, echoed on purpose so a report has one to mask. */
  readonly key: string;
}

export const { Given, When, Then, Before } = root;

// Runs before every scenario, in the root and in every group: the first thing in the journal.
Before(() => {
  journal.clear();
  journal.record("root:before");
});

Given("a root step exists", () => {
  journal.record("root:seen");
});

// `env` is typed from the schema: CAFE_NAME is a string, and CAFE_LOYALTY_KEY is `string | undefined` at the root.
Given("the cafe is called {string}", (name: string, { env, ensure }) => {
  ensure(env.CAFE_NAME).toBe(name);
});

Given("the root hook ran once", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry === "root:before")).toEqual(["root:before"]);
});

Then("the root setup ran first", ({ ensure }) => {
  ensure(journal.entries()[0]).toBe("root:before");
});

Then("{drink} is on the menu", (name: Drink, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});

// A call through the root's `http`: its base URL and its `api-key` header came from `env`.
When("I ask the cafe for the price of a {drink}", async (name: string, { http, state }) => {
  state.reply = await http.route("menu", name).returns<MenuReply>().get();
});

Then("the cafe answers {int}", (price: number, { state, ensure }) => {
  ensure(state.reply.status).toBe(200);
  ensure(state.reply.data.price).toBe(price);
});

Then("the cafe saw the key from the env", ({ state, env, ensure }) => {
  ensure(state.reply.data.key).toBe(env.CAFE_API_KEY);
});

// The ledger holds one record for the call. A record names headers and never holds a value.
Then("the ledger holds one exchange and the key is not in it", ({ env, ensure }) => {
  const exchanges = scenarioExchanges();
  ensure(exchanges.length).toBe(1);
  ensure(exchanges[0]?.params.header).toEqual(["api-key"]);
  ensure(JSON.stringify(exchanges).includes(env.CAFE_API_KEY)).toBe(false);
});

// The runner configs set CAFE_RELAY_TOKEN (a made-up value) in the process environment, and no env declares it `.secret()`. Its
// name looks like a secret, so the run registers it with the redactor when it starts, in this worker, whatever --format is.
const RELAY_TOKEN_NAME = "CAFE_RELAY_TOKEN";
Then("the cafe's relay token never appears in what the run reports", ({ ensure }) => {
  const token = process.env[RELAY_TOKEN_NAME] ?? "";
  ensure(token.length > 0).toBe(true);
  ensure(redact(`the relay answered ${token}`)).toBe(`the relay answered ‹${RELAY_TOKEN_NAME}›`);
});
