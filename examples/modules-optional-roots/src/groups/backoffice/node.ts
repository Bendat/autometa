import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/**
 * The `backoffice` group, and the two modules of it. This file is the group's whole environment: its steps are defined
 * here, and each module's steps import their module from it.
 *
 * Both modules are declared here, not each in its own file, so a run with `-m reports` still has `orders` in the tree.
 * Loading `../node.ts` from either module's `relativeRoots.steps` loads the root (through the import), the group and both
 * modules. Each module's own steps are loaded only for that module.
 */
export const backoffice = root.group("backoffice", {
  state: { loaded: slot<boolean>() },
});

export const reports = backoffice.module("reports", {
  state: { reportsSeen: slot<boolean>() },
});

export const orders = backoffice.module("orders", {
  state: { ordersSeen: slot<boolean>() },
});

export const { Given, Then } = backoffice;

Given("the backoffice steps are loaded", ({ state }) => {
  state.loaded = true;
});

Then("the backoffice steps should be available", ({ state, ensure }) => {
  ensure(state.has("loaded") && state.loaded).toStrictEqual(true);
});
