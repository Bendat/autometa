import type { Http } from "../../../tokens";
import type { BaristaSession } from "./barista-session";

/** The cafe's client, with the barista's bearer token and an `accept` header added: what every request of the module shares. */
export const ordersApi = (http: Http, barista: BaristaSession): Http =>
  http.with({ headers: { authorization: `Bearer ${barista.token}`, accept: "application/json" } });
