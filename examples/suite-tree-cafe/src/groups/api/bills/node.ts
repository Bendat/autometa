import { provide } from "@autometa/autometa";
import { api } from "../node";
import { BillsClient } from "./bills-client";
import { stampCard } from "../../../packs/stamp-card";

/**
 * `api/bills`: a module that changes what the rest of the tree uses. Its first layer overrides `http` (the root's
 * package fixture) so every call of the module is under `/bills`: `route("bills")` returns a new client, and the
 * override keeps the ledger and the secret masking of the client it was made from. Its second layer builds the bills
 * client from that overridden `http`: `provide(BillsClient)` reads its deps from the layer's view. A fixture that reads a name its own layer overrides is an error (AM2518), so the client is in a
 * layer of its own: `layers(...)` makes the order visible.
 *
 * It also attaches the `stampCard` pack. A pack's steps run with the world of the node it is attached to, so the pack's
 * `http` is this module's overridden one, and its card lives under `/bills`.
 */
export const bills = api.module("bills", {
  use: [stampCard],
  // #region wiring
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http }) => http.route("bills")) },
      { billsClient: provide(BillsClient) }
    );
  },
  // #endregion wiring
});
export const { Given, When, Then } = bills;
