// #region takeaway-steps
import { Then } from "#groups/orders/takeaway";

Then("the cup reads {string}", (label: string, { state, ensure }) => {
  ensure(`${state.order.data.customer}: ${state.order.data.drink}`).toBe(label);
});
// #endregion
