import { root } from "../../suite";

/**
 * The `loyalty` group needs the loyalty key. The root declares it optional; here `parent.CAFE_LOYALTY_KEY.required()`
 * makes it required, and `requires` skips every scenario of the group (and its modules) when the profile has no key,
 * instead of failing them.
 */
export const loyalty = root.group("loyalty", {
  env: (parent) => ({ CAFE_LOYALTY_KEY: parent.CAFE_LOYALTY_KEY.required() }),
  requires: ["CAFE_LOYALTY_KEY"],
});
export const { Given, Then } = loyalty;
