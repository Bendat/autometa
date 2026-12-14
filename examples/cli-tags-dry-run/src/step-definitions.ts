import { defineSuite } from "@autometa/autometa";

import { journal } from "./support/journal";
import { drink } from "./support/parameter-types";
import { newCafeWorld } from "./world";

/**
 * The root of the suite tree. `cafe` is a scenario fixture: each scenario gets its own record, with the defaults the
 * old builder's world had, so a step reads `app.cafe.open` without a slot having to be set first.
 */
export const root = defineSuite({
  parameterTypes: [drink],
  fixtures() {
    return { cafe: newCafeWorld };
  },
});

export const { Given, When, Then, BeforeFeature, AfterFeature, Before, After, BeforeStep, AfterStep } = root;

// Every hook writes to the journal. A dry run must leave the journal empty.
BeforeFeature(() => {
  journal("hook:BeforeFeature");
});

AfterFeature(() => {
  journal("hook:AfterFeature");
});

Before(({ scenario }) => {
  journal(`scenario:${scenario.name}`);
});

After(() => {
  journal("hook:AfterScenario");
});

BeforeStep(() => {
  journal("hook:BeforeStep");
});

AfterStep(() => {
  journal("hook:AfterStep");
});
