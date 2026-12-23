// #region domain-node
import { Till } from "../../../lib/orders/till";
import { root } from "../suite";

/** The `orders` group as the `domain` kind sees it: each scenario has a till of its own. */
export const orders = root.group("orders", {
  fixtures({ fixture }) {
    return { till: fixture(() => new Till()) };
  },
});
export const { Given, When, Then } = orders;
// #endregion
