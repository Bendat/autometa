import { defineSuite, slot } from "@autometa/autometa";
import { audit, clearAudit, labelOf } from "./decorators";
import { Till } from "./till";

export const root = defineSuite({
  state: { till: slot<Till>() },
});

export const { Given, When, Then, Before } = root;

Before(() => {
  clearAudit();
});

Then("the till class is labelled {string}", (label: string, { ensure }) => {
  ensure(labelOf(Till)).toBe(label);
});

Given("a till", ({ state }) => {
  state.till = new Till();
});

When("{int} is rung up", (amount: number, { state }) => {
  state.till.ringUp(amount);
});

Then("the till holds {int}", (total: number, { state, ensure }) => {
  ensure(state.till.total).toBe(total);
});

Then("the audit log reads {string}", (expected: string, { ensure }) => {
  ensure(audit().join(", ")).toBe(expected);
});
