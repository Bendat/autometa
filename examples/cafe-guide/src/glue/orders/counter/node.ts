// #region counter-node
import { orders } from "../node";
import { counterPhrases } from "./counter.pack";

/** `orders/counter`: a module with no step code. Its steps are the phrases of the mapping beside it. */
export const counter = orders.module("counter", {
  use: [counterPhrases],
});
// #endregion
