/** What the café sells, and for how much. The menu is written once: the parameter type, the matcher and the API all read it. */
export const PRICES = { espresso: 3, latte: 4, cortado: 4 } as const;

export type Drink = keyof typeof PRICES;

export const DRINKS = Object.keys(PRICES) as readonly Drink[];

export const isDrink = (text: string): text is Drink => text in PRICES;
