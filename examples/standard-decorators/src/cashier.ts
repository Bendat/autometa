import { inject, injectable } from "@autometa/autometa";

/** What the day's sales add up to: a fixture the cashier is given. */
export class Receipts {
  readonly lines: string[] = [];
}

/**
 * A class provided as a fixture (`provide(Cashier)`): `@injectable()` says it takes part, and `@inject(Receipts)` gives
 * its `accessor` field the instance of `Receipts` once the cashier is built. The field is private (`#receipts`), which
 * needs the decorator metadata a compiler gives (`Symbol.metadata`): Autometa defines it where the runtime has none.
 */
@injectable()
export class Cashier {
  @inject(Receipts) accessor #receipts!: Receipts;

  ringUp(item: string): void {
    this.#receipts.lines.push(item);
  }

  /** Whether the private accessor holds this fixture. */
  keeps(receipts: Receipts): boolean {
    return this.#receipts === receipts;
  }
}
