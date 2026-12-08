/**
 * What the Brew Buddy steps share, as the suite tree declares it.
 *
 * - `scenarioSlots` are the state slots of one scenario: every scenario starts with them empty (see `suite.ts`).
 * - `SharedState` is what the scenarios of one feature file share: the aliases a step remembered and the lifecycle
 *   record. It is a feature-scoped fixture (`app.shared`), built once per feature file.
 */
import { slot } from "@autometa/core";
import type { InventoryItem, LoyaltyAccount, MenuItem, Order } from "../../.api/src/types/domain.js";
import type { MenuRegion } from "./utils/regions";

export interface OrderErrorState {
  readonly status: number | undefined;
  readonly body: unknown;
}

/** The slots of a scenario. A slot is empty until a step or a hook sets it. */
export const scenarioSlots = {
  createdItems: slot<string[]>(),
  menuSnapshot: slot<MenuItem[]>(),
  lastMenuItem: slot<MenuItem>(),
  order: slot<Order>(),
  expectOrderFailure: slot<boolean>(),
  lastOrderError: slot<OrderErrorState | undefined>(),
  orders: slot<Map<string, { ticketId: string; status: string; events: unknown[] }>>(),
  loyaltyAccount: slot<LoyaltyAccount>(),
  lastInventory: slot<InventoryItem>(),
  brewRatio: slot<string>(),
  region: slot<MenuRegion>(),
  priceUpdates: slot<Array<{ readonly name: string; readonly price: number }>>(),
  recipes: slot<Array<{ name: string; base: string; additions: string }>>(),
  tastingNotes: slot<Map<string, string>>(),
  brewRatios: slot<Map<string, string>>(),
  expectedStatusSequence: slot<string[]>(),
  simulatedEvents: slot<Array<{ event: string; data: unknown }>>(),
  lastPickupCode: slot<string>(),
};

/** The slots as a step reads them: `state.order`, and `state.has("order")` to ask before reading. */
export type ScenarioState = { -readonly [K in keyof typeof scenarioSlots]: (typeof scenarioSlots)[K]["~slot"] } & {
  has(key: keyof typeof scenarioSlots & string): boolean;
};

/** A slot that may be legitimately empty: the value, or `undefined` when nothing set it in this scenario. */
export function recall<K extends keyof typeof scenarioSlots & string>(
  state: ScenarioState,
  key: K
): ScenarioState[K] | undefined {
  return state.has(key) ? state[key] : undefined;
}

/**
 * A step an `AfterStep` hook saw. The tree's `AfterStep` world does not say how the step ended (a hook also runs after a
 * step whose handler threw), so no outcome is recorded.
 */
export interface LifecycleStepRecord {
  readonly scenario: string;
  readonly step: string;
}

export interface LifecycleMetrics {
  beforeFeatureRuns: number;
  afterFeatureRuns: number;
  scenarioOrder: string[];
  stepHistory: LifecycleStepRecord[];
}

export interface Aliases {
  readonly tickets: Map<string, string>;
  readonly orders: Map<string, Order>;
  readonly recipes: Map<string, string>;
}

/** What the scenarios of one feature file share. */
export interface SharedState {
  readonly aliases: Aliases;
  readonly lifecycle: LifecycleMetrics;
}

export function createSharedState(): SharedState {
  return {
    aliases: { tickets: new Map(), orders: new Map(), recipes: new Map() },
    lifecycle: { beforeFeatureRuns: 0, afterFeatureRuns: 0, scenarioOrder: [], stepHistory: [] },
  };
}
