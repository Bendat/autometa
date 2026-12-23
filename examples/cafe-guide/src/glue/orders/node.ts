import { slot } from "@autometa/autometa";
import { root } from "../../suite";

// #region orders-node
/**
 * The `orders` group: the folder `orders` under `src/features`, which `modules.discover` in the config finds. It sees
 * everything the root declares, and adds a slot of its own: `customer`, seen by every module below the group.
 */
export const orders = root.group("orders", {
  state: { customer: slot<string>() },
});
export const { Given, When, Then, Before } = orders;
// #endregion
