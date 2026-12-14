import type { HttpClient } from "@autometa/autometa";
import { loyaltyApi } from "./tokens";

/** What the loyalty service says about a card. */
export interface Card {
  readonly holder: string;
  readonly stamps: number;
}

/** The loyalty service, as the cafe asks it things. A step says what it wants; this class says how the service is asked. */
export class LoyaltyCards {
  static deps = [loyaltyApi] as const;

  constructor(private readonly loyalty: HttpClient) {}

  async of(holder: string): Promise<Card> {
    const response = await this.loyalty.route("cards", holder).returns<Card>().get();
    return response.data;
  }
}
