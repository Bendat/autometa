import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

/**
 * Throws when the test asked for this hook to fail, by its name: `BeforeAll`, `BeforeFeature`, `AfterAll` or `teardown`.
 * Unset, none does. The variable is read when the hook runs, not while the file loads.
 */
const failIf = (name: string): void => {
  if (process.env.PLAYBOOK_FAIL === name) {
    throw new Error(`${name} failed: the till would not start`);
  }
};

export const root = defineSuite({
  fixtures: ({ fixture }) => ({
    // A worker fixture: set up once, closed when the process ends. A close that throws fails the run too.
    drawer: fixture(
      ({ cleanup }) => {
        cleanup.add("close the drawer", () => failIf("teardown"));
        return "drawer";
      },
      { scope: "worker" }
    ),
  }),
});

root.BeforeAll(() => failIf("BeforeAll"));
root.BeforeFeature(() => failIf("BeforeFeature"));
root.AfterAll(() => failIf("AfterAll"));

root.Given("the till is open", ({ app }) => {
  void app.drawer;
  journal("step: the till is open");
});
