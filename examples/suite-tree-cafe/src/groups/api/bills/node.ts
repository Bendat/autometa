import { api } from "../node";
import { BillsClient } from "../../../http";

/**
 * `api/bills`: a module that changes what the rest of the tree uses. Its first layer overrides `http` (the root's
 * package fixture) so the module talks to the bills service; its second layer builds the bills client from that
 * overridden `http`. A fixture that reads a name its own layer overrides is an error (AM2518), so the client is in a
 * layer of its own: `layers(...)` makes the order visible.
 */
export const bills = api.module("bills", {
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http }) => http.with("/bills")) },
      { billsClient: ({ http }) => new BillsClient(http) }
    );
  },
});
export const { Given, When, Then } = bills;
