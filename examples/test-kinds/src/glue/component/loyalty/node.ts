import { LoyaltyApi } from "../../../lib/loyalty/loyalty-api";
import { root } from "../suite";

export const loyalty = root.group("loyalty", {
  fixtures({ fixture }) {
    return { api: fixture(() => new LoyaltyApi()) };
  },
});
export const { Given, When, Then } = loyalty;
