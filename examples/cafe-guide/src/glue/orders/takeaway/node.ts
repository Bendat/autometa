// #region takeaway-node
import { orders } from "../node";

/** `orders/takeaway`: a module of the `orders` group. It sees what the group sees, and what it declares is its own. */
export const takeaway = orders.module("takeaway", {});
export const { Then } = takeaway;
// #endregion
