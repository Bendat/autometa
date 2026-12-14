import { httpSteps } from "@autometa/autometa/http/steps";
import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/**
 * The `api` group: a folder of its own under `src/groups`, declared in `modules.groups` of the config. Its `state`
 * slot is seen by every module below it (see `orders`).
 *
 * It also adds a second service to every scenario below it: `loyaltyApi` is a client derived from the root's `http`.
 * `with(...)` gives it its own base URL and key, and shares everything else, so a call to either service lands in the
 * same ledger, in the order the calls were made, and the key is masked like the root's. A derived client keeps the
 * headers it inherits, so the cafe's `api-key`, which the loyalty service has no business seeing, is taken off with
 * `withoutHeader`.
 */
export const api = root.group("api", {
  use: [httpSteps],
  state: { customer: slot<string>() },
  fixtures() {
    return {
      loyaltyApi: ({ http, env, app }) =>
        http
          .with({ baseUrl: env.LOYALTY_URL ?? app.stub.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
          .withoutHeader("api-key"),
    };
  },
});
export const { Given, When, Then, Before, After, BeforeRule, AfterRule } = api;
