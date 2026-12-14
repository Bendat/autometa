import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/** What the loyalty service answers to `GET /cards/<holder>`; `key` is the header it saw. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
  readonly path: string;
  readonly key: string;
}

/**
 * The `loyalty` group talks to the loyalty service and needs its key. The root declares it optional; here `parent.CAFE_LOYALTY_KEY.required()`
 * makes it required, and `requires` skips every scenario of the group (and its modules) when the profile has no key,
 * instead of failing them.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
  state: { card: slot<LoyaltyCard>() },
  // Every call in the group goes to the loyalty service, with the key from the env. `override(...)` reads the root's
  // client and returns one derived from it, so the ledger and the masking come along; the key is a `string` here.
  fixtures({ override }) {
    return {
      http: override(({ http, env, app }) =>
        http
          .with({ baseUrl: env.LOYALTY_URL ?? app.stub.loyaltyUrl, headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY } })
          .withoutHeader("api-key")
      ),
    };
  },
});
export const { Given, When, Then } = loyalty;
