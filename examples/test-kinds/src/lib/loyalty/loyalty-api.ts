import { StampCard } from "./stamp-card";

export interface CardReply {
  readonly status: number;
  readonly body: { readonly stamps: number };
}

/** The loyalty app as its callers see it. The `component` kind goes through it. */
export class LoyaltyApi {
  private readonly card = new StampCard();

  post(purchase: { readonly drinks: number }): CardReply {
    this.card.stamp(purchase.drinks);
    return { status: 201, body: { stamps: this.card.stamps() } };
  }

  get(): CardReply {
    return { status: 200, body: { stamps: this.card.stamps() } };
  }
}
