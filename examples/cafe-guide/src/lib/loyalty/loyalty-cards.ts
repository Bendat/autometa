// #region loyalty-cards
import type { HTTP, HTTPResponse } from "@autometa/autometa";

/** What the loyalty service answers to `GET /cards/<holder>`. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
}

/** The loyalty service's cards. It is given its client, so it says nothing about where the service is or who may call it. */
export class LoyaltyCards {
  constructor(private readonly http: HTTP) {}

  /** The whole response, so a step sees the status before it reads the card: a 503 is not a card. */
  cardOf(holder: string): Promise<HTTPResponse<LoyaltyCard>> {
    return this.http.route("cards", holder).returns<LoyaltyCard>().get();
  }
}
// #endregion
