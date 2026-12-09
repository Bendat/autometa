import { root } from "../../steps/root.steps";
import { journal } from "../../steps/journal";

export const returns = root.group("returns");
export const { When } = returns;
// The late-returns module declares its node, with no steps of its own: its feature runs the group's definition.
export const lateReturns = returns.module("late-returns");

When("the customer asks for a refund", () => journal("express refund policy"));
