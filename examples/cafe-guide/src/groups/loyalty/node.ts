import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/** What the loyalty service answers to `GET /cards/<holder>`. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
}

// #region loyalty-node
/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares the key optional; here it becomes
 * required, and `requires` skips every scenario of the group, with the reason, when a profile has no key.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: slot<LoyaltyCard>() },
  // #region loyalty-http
  // Every call in the group goes to the loyalty service. `override` reads the root's client and returns one derived from it,
  // so the ledger and the masking come along; it has its own base URL and key, and not the café's, and none of the café's spec.
  fixtures({ override }) {
    return {
      http: override(({ http, env, app }) =>
        http
          .with({ baseUrl: env.LOYALTY_URL ?? app.cafe.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
          .withoutHeader("api-key")
          .withSpec(null)
      ),
    };
  },
  // #endregion
});
export const { Given, When, Then } = loyalty;
// #endregion
