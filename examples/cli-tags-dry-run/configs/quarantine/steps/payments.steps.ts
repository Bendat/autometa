import { defineSuite } from "@autometa/autometa";

import { journal } from "./journal";

export const root = defineSuite({});
export const { When } = root;

When("the customer pays by card", () => journal("paid: card"));
When("the customer pays with a voucher", () => journal("paid: voucher"));
When("the customer pays with cash", () => journal("paid: cash"));
When("the customer pays with cheque", () => journal("paid: cheque"));
