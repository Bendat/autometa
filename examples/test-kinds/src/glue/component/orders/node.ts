// #region component-node
import { slot } from "@autometa/autometa";

import { OrdersApi, type OrderReply } from "../../../lib/orders/orders-api";
import { root } from "../suite";

/** The same group for the `component` kind: it holds the app's interface and its last reply. */
export const orders = root.group("orders", {
  state: { reply: slot<OrderReply>() },
  fixtures({ fixture }) {
    return { api: fixture(() => new OrdersApi()) };
  },
});
export const { Given, When, Then } = orders;
// #endregion
