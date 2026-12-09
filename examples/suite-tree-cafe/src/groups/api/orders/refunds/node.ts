import { orders } from "../node";

/**
 * `api/orders/refunds`: a submodule of the orders module, declared in the config as `submodules: ["refunds"]` under
 * `orders`. It sees its own steps, the orders module's, the api group's and the root's. Its path is three levels down.
 */
export const refunds = orders.module("refunds", {});
export const { Given, Then, Before, After } = refunds;
