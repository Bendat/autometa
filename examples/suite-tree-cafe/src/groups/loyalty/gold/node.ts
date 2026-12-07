import { loyalty } from "../node";

/**
 * `loyalty/gold` also needs a gold card number, which no committed file sets. Its scenarios are skipped, with the
 * reason in the report, until a profile or `.env.local` sets `CAFE_GOLD_CARD`.
 */
export const gold = loyalty.module("gold", {
  env: (parent) => ({ CAFE_GOLD_CARD: parent.CAFE_GOLD_CARD.required() }),
  requires: ["CAFE_GOLD_CARD"],
});
export const { Given } = gold;
