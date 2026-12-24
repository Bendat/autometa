import { type OrderReply, When } from "../suite";

// #region payment-voucher-step
When("a customer orders a {drink} and pays with a voucher", async (name, { http, state }) => {
  state.order = await http.route("orders").data({ drink: name, payment: "voucher" }).returns<OrderReply>().post();
});
// #endregion
