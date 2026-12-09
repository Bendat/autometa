import { root } from "../../steps/root.steps";
import { journal } from "../../steps/journal";

export const returns = root.group("returns");
export const { When } = returns;

When("the customer asks for a refund", () => journal("express refund policy"));
