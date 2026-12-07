import { defineEnv, defineMatcher, defineParameterType, defineSuite, e } from "@autometa/core";
import { openDatabase } from "./db";
import { makeHttp } from "./http";
import { journal } from "./journal";

const MENU = ["espresso", "latte", "cortado"] as const;

/** `{drink}` in a step's text: one of the drinks the cafe sells. */
const drink = defineParameterType({
  name: "drink",
  regexp: /espresso|latte|cortado/,
  transformer: (text: string) => text,
});

/** `ensure(drink).toBeOnTheMenu()`, and `is.toBeOnTheMenu()` inside `toEqual`. */
const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({ pass: (MENU as readonly string[]).includes(actual) }),
});

/**
 * What the cafe reads from its environment. The values come from `.env` (committed, with harmless demo values), then
 * `.env.<profile>`, `.env.local` (never committed), the process, and `--env KEY=VALUE`. A key the root leaves optional
 * is made required by the group that needs it (see `groups/loyalty`).
 */
const cafeEnv = defineEnv({
  CAFE_NAME: e.string().default("The Corner Cafe"),
  CAFE_URL: e.url().default("https://cafe.example"),
  // Optional at the root: only the loyalty group needs the key, and only the gold module needs the card.
  CAFE_LOYALTY_KEY: e.string().secret().optional(),
  CAFE_GOLD_CARD: e.string().optional(),
});

/**
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node and the functions that declare on it.
 */
export const root = defineSuite({
  env: cafeEnv,
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu } },
  fixtures({ fixture, packageFixture }) {
    return {
      // A package fixture sits at the top of the world: `({ http }) => ...`, not `app.http`. One client per scenario.
      http: packageFixture(({ env }) => makeHttp(env.CAFE_URL)),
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
    };
  },
});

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

Then("{drink} is on the menu", (name: string, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});
