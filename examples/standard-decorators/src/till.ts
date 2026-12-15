import { audited, labelled } from "./decorators";

/**
 * A class that uses both decorators in plain TypeScript: `@labelled` on the class, `@audited` on an `accessor` field.
 * The compiler of each host has to lower both before Node can run the file.
 */
@labelled("Till")
export class Till {
  @audited accessor total = 0;

  ringUp(amount: number): void {
    this.total += amount;
  }
}
