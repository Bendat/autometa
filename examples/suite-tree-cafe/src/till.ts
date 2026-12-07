/**
 * The cafe's till, a stand-in for a service the steps would call. It prices an order and says whether the cafe
 * accepted it, the way a response would: a status and a body.
 */
const PRICES: Readonly<Record<string, number>> = { espresso: 3, latte: 4, cortado: 4 };

export interface PlacedOrder {
  readonly status: 201 | 422;
  readonly body: { readonly id?: string; readonly drink: string; readonly quantity: number; readonly total?: number; readonly error?: string };
}

let issued = 0;

export const till = {
  /** An order of one or more drinks is accepted and priced; zero drinks is refused. */
  place: (drink: string, quantity: number): PlacedOrder => {
    if (quantity < 1) {
      return { status: 422, body: { drink, quantity, error: "an order needs at least one drink" } };
    }
    issued += 1;
    return { status: 201, body: { id: `order-${issued}`, drink, quantity, total: (PRICES[drink] ?? 0) * quantity } };
  },
};
