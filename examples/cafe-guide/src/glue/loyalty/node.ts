import { response, type HTTPResponse } from "@autometa/autometa";
import { LoyaltyCards, type LoyaltyCard } from "../../lib/loyalty/loyalty-cards";
import { root } from "../../suite";

// #region loyalty-node
/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares the key optional; here it becomes
 * required. When a profile has no key, `requires` keeps every scenario of the group from running, and each is reported as
 * pending with the reason.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: response<HTTPResponse<LoyaltyCard>>("Look Up Card") },
  // #region loyalty-fixtures
  fixtures({ fixture, layers, override }) {
    return layers(
      {
        // #region loyalty-http
        // Every call in the group goes to the loyalty service. The client is derived from the root's, so it records and masks
        // as that one does. The café's `api-key` belongs to the café's address and is not sent to this one, so the loyalty key
        // is given here, with the address it belongs to. The café's OpenAPI document does not describe this service.
        http: override(({ http, env, app }) =>
          http
            .with({ baseUrl: env.LOYALTY_URL ?? app.cafe.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
            .withSpec(null)
        ),
        // #endregion
      },
      { cards: fixture(({ http }) => new LoyaltyCards(http)) }
    );
  },
  // #endregion
});
export const { Given, When, Then } = loyalty;
// #endregion
