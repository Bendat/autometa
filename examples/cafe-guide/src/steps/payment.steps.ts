import { type OrderReply, Given, Then, When } from "../suite";

// #region payment-steps
// #region payment-voucher-step
When("a customer orders a {drink} and pays with a voucher", async (name, { http, state }) => {
  state.order = await http.route("orders").data({ drink: name, payment: "voucher" }).returns<OrderReply>().post();
});
// #endregion

// #region payment-pending-step
// A step can end its scenario as pending: it is reported with its reason, and it is never failed or passed.
Given("a gift card is presented", ({ skip }) => {
  skip("the café does not take gift cards yet");
});
// #endregion
// #endregion
