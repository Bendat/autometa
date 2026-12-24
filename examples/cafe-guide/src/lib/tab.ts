import { PRICES, type Drink } from "../menu";

/** What one customer owes: the price of each drink put on the tab. */
export class Tab {
  private sum = 0;

  add(drink: Drink): void {
    this.sum += PRICES[drink];
  }

  get total(): number {
    return this.sum;
  }
}
