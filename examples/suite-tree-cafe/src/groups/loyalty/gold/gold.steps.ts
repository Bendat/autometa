import { Given } from "#groups/loyalty/gold";

Given("the gold card is {string}", (card: string, { env, ensure }) => {
  ensure(env.CAFE_GOLD_CARD).toBe(card);
});
