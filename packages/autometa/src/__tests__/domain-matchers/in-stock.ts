import { defineMatcher } from "@autometa/autometa";

/** What the café's stock system answers, over the network or from a database. */
export interface Stock {
  countOf(drink: string): Promise<number>;
}

/** `await ensure("Latte").toBeInStock(stock)`: asynchronous, because its `check` returns a promise. */
export const toBeInStock = defineMatcher({
  check: async (drink: string, stock: Stock) => ({
    pass: (await stock.countOf(drink)) > 0,
    message: (negated) => `${drink} is ${negated ? "" : "not "}in stock`,
  }),
});

/** A matcher built on another: its verdict is the one `toBeInStock` gives for the line's drink. */
export const toBeMakeable = defineMatcher({
  check: (line: { readonly drink: string }, stock: Stock) => toBeInStock.check(line.drink, stock),
});
