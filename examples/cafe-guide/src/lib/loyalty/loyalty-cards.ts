// #region loyalty-cards
import type { HTTP } from "@autometa/autometa";

/** What the loyalty service answers to `GET /cards/<holder>`. */
export interface LoyaltyCard {
  readonly holder: string;
  readonly stamps: number;
}

/** The loyalty service's cards. It is given its client, so it says nothing about where the service is or who may call it. */
export class LoyaltyCards {
  constructor(private readonly http: HTTP) {}

  async cardOf(holder: string): Promise<LoyaltyCard> {
    return (await this.http.route("cards", holder).returns<LoyaltyCard>().get()).data;
  }
}
// #endregion
