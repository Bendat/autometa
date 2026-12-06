import { defineMatcher, defineParameterType, defineSuite } from "@autometa/suite-tree";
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
 * The root of the tree. Every group and module below it sees these steps, hooks, parameter types and matchers.
 * `defineSuite` returns the node and the functions that declare on it.
 */
export const root = defineSuite({
  parameterTypes: [drink],
  assertions: { matchers: { toBeOnTheMenu } },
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

Given("the root hook ran once", ({ ensure }) => {
  ensure(journal.entries().filter((entry) => entry === "root:before")).toEqual(["root:before"]);
});

Then("the root setup ran first", ({ ensure }) => {
  ensure(journal.entries()[0]).toBe("root:before");
});

Then("{drink} is on the menu", (name: string, { ensure }) => {
  ensure(name).toBeOnTheMenu();
});
