import { defineSuite, slot } from "@autometa/autometa";

/**
 * The root of the tree. Every group and module below it sees these steps and hooks, so features that the Vitest plugin
 * runs in the `api` group can use them without any re-registration.
 *
 * `state` is what a scenario remembers. `lifecycle` is the ordered record of the hooks that ran in this scenario: a
 * fixture, so each scenario starts with an empty one and the hooks of every node add to the same array.
 */
export const root = defineSuite({
  state: { rootSeen: slot<boolean>() },
  fixtures() {
    return {
      lifecycle: (): string[] => [],
    };
  },
});

export const { Given, When, Then, Before } = root;

// Runs once per scenario, in the root and in every group. The root's runs first on equal order.
Before(({ app }) => {
  app.lifecycle.push("root:before");
});

Given("a root step exists", ({ state }) => {
  state.rootSeen = true;
});

Given("the root hook ran once", ({ app, ensure }) => {
  ensure(app.lifecycle.filter((entry) => entry === "root:before")).toStrictEqual(["root:before"]);
});

Then("the root setup ran first", ({ app, ensure }) => {
  ensure(app.lifecycle[0]).toStrictEqual("root:before");
});
