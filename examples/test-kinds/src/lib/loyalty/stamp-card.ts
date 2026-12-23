/** The loyalty app's model of one card: the tenth stamp is a free drink, and the card starts again. */
export class StampCard {
  private held = 0;

  stamp(count = 1): void {
    this.held = (this.held + count) % 10;
  }

  stamps(): number {
    return this.held;
  }
}
