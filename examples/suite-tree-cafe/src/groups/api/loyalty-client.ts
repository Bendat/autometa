import type { HTTPWithOptions } from "@autometa/autometa/http";
import type { Env, Http, Stub } from "../../tokens";
import type { LoyaltyApi } from "./tokens";

/**
 * The loyalty service's client, derived from the cafe's: `with(...)` gives it its own base URL and key and shares everything else,
 * so a call to either service lands in the same ledger, and the key is masked like the cafe's. A derived client keeps the headers
 * it inherits, so the cafe's `api-key`, which the loyalty service has no business seeing, is taken off with `withoutHeader`.
 *
 * It is a function, not a class: what it makes is a client, not a thing of the cafe's own, and `provide.factory` is how a function
 * takes part in the same wiring as the classes.
 */
export function loyaltyClient(
  http: Http,
  env: Env,
  stub: Stub,
  options: { readonly fallbackKey?: string; readonly spec?: HTTPWithOptions["spec"] } = {}
): LoyaltyApi {
  return http
    .with({
      baseUrl: env.LOYALTY_URL ?? stub.loyaltyUrl,
      headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY ?? options.fallbackKey },
      ...(options.spec === undefined ? {} : { spec: options.spec }),
    })
    .withoutHeader("api-key");
}
