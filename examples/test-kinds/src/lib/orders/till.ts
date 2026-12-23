const PRICES: ReadonlyMap<string, number> = new Map([
  ["espresso", 3],
  ["latte", 4],
]);

/** The orders app's model of one order. The `domain` kind calls it directly. */
export class Till {
  private sum = 0;

  add(drink: string, quantity: number): void {
    const price = PRICES.get(drink);
    if (price === undefined) throw new Error(`"${drink}" is not on the menu`);
    this.sum += price * quantity;
  }

  bill(): number {
    return this.sum;
  }
}
