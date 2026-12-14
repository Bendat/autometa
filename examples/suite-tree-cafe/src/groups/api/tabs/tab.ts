import { sightings } from "../../../db";
import { scenario } from "../../../tokens";

/**
 * A tab, which lives as long as the scenario that opened it: it is built for the scenario's first read, and closed when
 * the scenario ends (`dispose`, which the engine runs with the scenario's other cleanups, in the reverse of the order
 * things were built).
 */
// #region class
export class Tab {
  static deps = [scenario] as const;

  readonly name: string;

  constructor(scenario: { readonly name: string }) {
    this.name = scenario.name;
  }

  dispose(): void {
    sightings.closedTabs.push(this.name);
  }
}
// #endregion class
