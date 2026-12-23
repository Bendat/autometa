import { StampCard } from "../../../lib/loyalty/stamp-card";
import { root } from "../suite";

export const loyalty = root.group("loyalty", {
  fixtures({ fixture }) {
    return { card: fixture(() => new StampCard()) };
  },
});
export const { Given, When, Then } = loyalty;
