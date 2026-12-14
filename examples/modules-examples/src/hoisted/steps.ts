import { defineSuite, slot } from "@autometa/autometa";

/**
 * The root of the `hoisted` environment's suite tree. The environment loads only this file, so its features run with
 * these steps and no grouped ones.
 */
export const hoisted = defineSuite({
  state: { hoistedSeen: slot<boolean>() },
});

export const { Given, Then } = hoisted;

Given("the hoisted steps are loaded", ({ state }) => {
  state.hoistedSeen = true;
});

Then("the hoisted step should run", ({ state, ensure }) => {
  ensure(state.hoistedSeen).toStrictEqual(true);
});
